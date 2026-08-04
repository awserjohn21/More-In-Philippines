//! Automatically deletes long-inactive, never-approved lawyer accounts. This runs
//! unattended -- there is no admin review step before deletion -- so it is gated behind an
//! explicit kill switch (`AUTO_LAWYER_CLEANUP_ENABLED`) that defaults to *disabled*. This
//! replaces the old manual flow (Super Admin reviewed a list, selected rows, confirmed) that
//! used to live at `api::lawyer_cleanup`.
//!
//! Two-phase scan+reverify, not a single locked batch scan: phase 1 is a cheap, unlocked
//! candidate scan (correctness never depends on it being fresh -- it's just a work list);
//! phase 2 gives each candidate its own transaction that re-runs the full eligibility filter
//! under `FOR UPDATE SKIP LOCKED` immediately before calling `delete_user_cascade`, so nothing
//! is ever deleted without a freshly-held lock confirming it. This also isolates failures --
//! one row erroring only rolls back its own transaction, not the whole batch, so a single
//! poison row can never block cleanup of every other eligible account. `SKIP LOCKED` (not
//! plain `FOR UPDATE`) matters if this backend ever runs multiple replicas: a row already
//! claimed by another instance is deferred to the next sweep instead of blocking this one.

use sqlx::PgPool;
use tracing::{error, info};

use crate::components::api::user_deletion::delete_user_cascade;
use crate::components::services::audit_log::{log_event, LogEventParams};

const POLL_MS: u64 = 3_600_000; // 1h -- inactivity is measured in days, no need to poll faster.
const BACKLOG_POLL_MS: u64 = 5_000; // cooldown while draining a full batch.
const MIN_POLL_MS: u64 = 1_000; // hard safety floor -- a misconfigured/zero env var must not busy-loop the DB.
const DEFAULT_INACTIVE_DAYS: i64 = 60;
const MIN_INACTIVE_DAYS: i64 = 30; // hard safety floor -- never trust the env var alone.
const BATCH_LIMIT: i64 = 200; // matches the old manual flow's per-request cap.

/// Starts the automated lawyer-cleanup worker. No-op unless `AUTO_LAWYER_CLEANUP_ENABLED=true`
/// -- the kill switch for this destructive, unattended sweep.
pub fn start_lawyer_cleanup_worker(pool: PgPool) {
    let enabled = std::env::var("AUTO_LAWYER_CLEANUP_ENABLED")
        .map(|v| v == "true")
        .unwrap_or(false);

    if !enabled {
        info!("[lawyer_cleanup] worker disabled (set AUTO_LAWYER_CLEANUP_ENABLED=true to enable)");
        return;
    }

    let poll_ms = std::env::var("LAWYER_CLEANUP_WORKER_POLL_MS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(POLL_MS)
        .max(MIN_POLL_MS);
    let inactive_days = std::env::var("INACTIVE_LAWYER_CLEANUP_DAYS")
        .ok()
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(DEFAULT_INACTIVE_DAYS)
        .max(MIN_INACTIVE_DAYS);

    tokio::spawn(async move {
        worker_loop(pool, poll_ms, inactive_days).await;
    });
}

async fn worker_loop(pool: PgPool, poll_ms: u64, inactive_days: i64) {
    info!(
        "[lawyer_cleanup] worker started (poll={}ms, inactive_days={})",
        poll_ms, inactive_days
    );
    loop {
        let sleep_for = match sweep(&pool, inactive_days).await {
            Ok(candidate_count) if candidate_count >= BATCH_LIMIT as usize => {
                info!("[lawyer_cleanup] full batch scanned ({candidate_count}); draining backlog");
                std::time::Duration::from_millis(BACKLOG_POLL_MS)
            }
            Ok(_) => std::time::Duration::from_millis(poll_ms),
            Err(e) => {
                error!("[lawyer_cleanup] phase 1 candidate scan failed: {e}");
                std::time::Duration::from_millis(poll_ms)
            }
        };
        tokio::time::sleep(sleep_for).await;
    }
}

/// Phase 1: unlocked scan for up to `BATCH_LIMIT` candidate ids. Phase 2: per candidate, its
/// own transaction re-runs the full eligibility filter under `FOR UPDATE SKIP LOCKED`, and
/// only that re-check result is ever deleted. Returns the phase-1 candidate count (used only
/// to decide whether to drain the backlog immediately).
async fn sweep(pool: &PgPool, inactive_days: i64) -> Result<usize, sqlx::Error> {
    let candidate_ids = sqlx::query_scalar!(
        r#"
        SELECT u.id FROM users u
         WHERE u.is_lawyer = true
           AND u.approval_status IN ('pending', 'rejected')
           AND GREATEST(u.created_at, COALESCE(u.last_login_at, u.created_at))
                 < NOW() - make_interval(days => $1::int)
         ORDER BY GREATEST(u.created_at, COALESCE(u.last_login_at, u.created_at)) ASC
         LIMIT $2
        "#,
        inactive_days as i32,
        BATCH_LIMIT
    )
    .fetch_all(pool)
    .await?;

    let mut deleted_npubs = Vec::new();

    for &user_id in candidate_ids.iter() {
        let mut tx = match pool.begin().await {
            Ok(tx) => tx,
            Err(e) => {
                error!(user_id, error = ?e, "[lawyer_cleanup] failed to open transaction");
                continue;
            }
        };

        let verified = sqlx::query!(
            r#"
            SELECT u.id, u.npub FROM users u
             WHERE u.id = $1
               AND u.is_lawyer = true
               AND u.approval_status IN ('pending', 'rejected')
               AND GREATEST(u.created_at, COALESCE(u.last_login_at, u.created_at))
                     < NOW() - make_interval(days => $2::int)
             FOR UPDATE SKIP LOCKED
            "#,
            user_id,
            inactive_days as i32
        )
        .fetch_optional(&mut *tx)
        .await;

        let row = match verified {
            Ok(Some(row)) => row,
            Ok(None) => {
                // No longer eligible, or locked by a concurrent instance -- benign, next cycle.
                let _ = tx.rollback().await;
                continue;
            }
            Err(e) => {
                error!(user_id, error = ?e, "[lawyer_cleanup] re-verification failed");
                let _ = tx.rollback().await;
                continue;
            }
        };

        match delete_user_cascade(&mut tx, row.id).await {
            Ok(()) => match tx.commit().await {
                Ok(()) => deleted_npubs.push(row.npub),
                Err(e) => error!(user_id = row.id, error = ?e, "[lawyer_cleanup] commit failed"),
            },
            Err(e) => {
                error!(user_id = row.id, error = ?e, "[lawyer_cleanup] cascade delete failed; skipping row");
                let _ = tx.rollback().await;
            }
        }
    }

    if !deleted_npubs.is_empty() {
        info!(
            "[lawyer_cleanup] auto-deleted {} inactive lawyer account(s)",
            deleted_npubs.len()
        );
        log_event(
            pool,
            LogEventParams {
                category: "account_admin",
                event_type: "account_admin.inactive_lawyers_auto_deleted",
                severity: "warning",
                actor_user_id: None,
                actor_npub: None,
                actor_role: Some("system"),
                message: "Automated sweep deleted inactive lawyer accounts",
                details: Some(serde_json::json!({
                    "deleted_count": deleted_npubs.len(),
                    "inactive_days": inactive_days,
                    "npubs": deleted_npubs
                })),
            },
        )
        .await;
    }

    Ok(candidate_ids.len())
}
