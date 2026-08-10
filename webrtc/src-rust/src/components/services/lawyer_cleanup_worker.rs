//! Automatically deletes long-inactive, never-approved lawyer accounts. This runs
//! unattended -- there is no admin review step before deletion -- so it is gated behind a
//! DB-backed runtime toggle (`lawyer_cleanup_worker_config`, migration 038) that Super Admin
//! controls from the UI, no backend restart required. The worker loop itself always spawns
//! at startup, but it defaults to *disabled* and stays inert (skips every sweep) until an
//! explicit UI action turns it on. The DB check fails closed on any read error, so a
//! database hiccup can never silently re-enable unattended deletions.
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
//!
//! A circuit breaker additionally caps cumulative deletions across a "backlog-drain
//! episode" (consecutive sweeps that each scan a full `BATCH_LIMIT` candidates) at
//! `BREAKER_CAP_PERCENT`% of the eligible pool size measured when the episode began. This
//! guards against a bug or bad migration that suddenly makes a large fraction of the lawyer
//! population look "eligible" -- rather than silently draining most of the pool before
//! anyone notices, the sweep trips and *stays* tripped for the rest of that episode once the
//! cap is spent (an operator must investigate; this does not self-heal mid-episode by
//! design). The baseline+cumulative watermark lives in `lawyer_cleanup_breaker_episode`
//! (not just this loop's stack), so a worker restart mid-episode can't silently reset --
//! and raise -- the effective cap, and the read-decide-write happens in one upsert
//! transaction so multiple replicas (if this backend is ever scaled out) serialize on one
//! shared baseline instead of racing to overwrite each other's view.

use sqlx::PgPool;
use tracing::{error, info};

use crate::components::api::user_deletion::delete_user_cascade;
use crate::components::services::audit_log::{log_event, LogEventParams};

const POLL_MS: u64 = 3_600_000; // 1h -- inactivity is measured in days, no need to poll faster.
const BACKLOG_POLL_MS: u64 = 5_000; // cooldown while draining a full batch.
const MIN_POLL_MS: u64 = 1_000; // hard safety floor -- a misconfigured/zero env var must not busy-loop the DB.
const DEFAULT_INACTIVE_DAYS: i64 = 60;
const MIN_INACTIVE_DAYS: i64 = 30; // hard safety floor -- never trust the env var alone.
const BATCH_LIMIT: i64 = 200;
const BREAKER_CAP_PERCENT: i64 = 20; // cumulative deletions per backlog-drain episode, capped at this % of the pool size measured when the episode began.
const BREAKER_EPISODE_STALE_SECS: i64 = 6 * (BACKLOG_POLL_MS as i64 / 1000); // 30s -- generous multiple of BACKLOG_POLL_MS so one slow sweep doesn't falsely start a new episode, but comfortably under POLL_MS (1h) so a genuinely-ended episode (backlog drained, normal cadence resumed) is detected before the next backlog batch reuses this row.

/// Starts the automated lawyer-cleanup worker loop. Always spawns -- the loop itself is
/// inert (skips every sweep) until Super Admin flips `lawyer_cleanup_worker_config.enabled`
/// on via the UI, which defaults to *disabled* (migration 038). That DB-backed flag is the
/// sole runtime gate, so toggling it in the UI takes effect on the very next poll cycle
/// with no backend restart required.
pub fn start_lawyer_cleanup_worker(pool: PgPool) {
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

/// Reads the Super Admin-facing runtime toggle (`lawyer_cleanup_worker_config`, singleton row
/// id=1). Fails closed (treats missing row / query error as disabled) so a DB hiccup can never
/// silently re-enable unattended deletions.
async fn runtime_toggle_enabled(pool: &PgPool) -> bool {
    sqlx::query_scalar!("SELECT enabled FROM lawyer_cleanup_worker_config WHERE id = 1")
        .fetch_optional(pool)
        .await
        .ok()
        .flatten()
        .unwrap_or(false)
}

async fn worker_loop(pool: PgPool, poll_ms: u64, inactive_days: i64) {
    info!(
        "[lawyer_cleanup] worker started (poll={}ms, inactive_days={})",
        poll_ms, inactive_days
    );
    loop {
        if !runtime_toggle_enabled(&pool).await {
            tokio::time::sleep(std::time::Duration::from_millis(poll_ms)).await;
            continue;
        }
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
           AND u.is_super_admin = false
           AND u.is_tech_admin = false
           AND u.is_head_tech_admin = false
           AND u.is_paralegal = false
           AND u.previously_approved = false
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

    let candidate_count = candidate_ids.len();
    // Only a backlog-drain batch can start/continue a breaker episode -- this guarantees
    // pool_size_at_start >= BATCH_LIMIT whenever the breaker is live, so the percentage cap
    // can never round down to a permanent 0, and a small, genuinely-not-backlogged sweep
    // always gets its full requested count without touching the persisted episode row.
    let is_backlog_batch = candidate_count >= BATCH_LIMIT as usize;
    let allowed: i64 = if is_backlog_batch {
        match pool.begin().await {
            Ok(mut breaker_tx) => {
                match reserve_breaker_budget(
                    &mut breaker_tx,
                    inactive_days as i32,
                    candidate_count as i64,
                )
                .await
                {
                    Ok(n) => match breaker_tx.commit().await {
                        Ok(()) => n,
                        Err(e) => {
                            error!(error = ?e, "[lawyer_cleanup] breaker commit failed; fail-closed this sweep");
                            0
                        }
                    },
                    Err(e) => {
                        error!(error = ?e, "[lawyer_cleanup] breaker budget check failed; fail-closed this sweep");
                        let _ = breaker_tx.rollback().await;
                        0
                    }
                }
            }
            Err(e) => {
                error!(error = ?e, "[lawyer_cleanup] failed to open breaker transaction; fail-closed this sweep");
                0
            }
        }
    } else {
        candidate_count as i64
    };

    if is_backlog_batch && (allowed as usize) < candidate_count {
        info!(
            "[lawyer_cleanup] circuit breaker limiting this sweep to {allowed}/{candidate_count} deletions ({BREAKER_CAP_PERCENT}% episode cap)"
        );
    }

    let mut deleted_npubs = Vec::new();

    for &user_id in candidate_ids.iter().take(allowed.max(0) as usize) {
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
               AND u.is_super_admin = false
               AND u.is_tech_admin = false
               AND u.is_head_tech_admin = false
               AND u.is_paralegal = false
               AND u.previously_approved = false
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

/// Pure cap arithmetic, split out from `reserve_breaker_budget` so it's unit-testable
/// without a live DB: caps cumulative deletions across an episode at `BREAKER_CAP_PERCENT`%
/// of the pool size recorded when the episode began, and never returns more than `requested`.
fn breaker_allowed(pool_size_at_start: i64, cumulative_deleted: i64, requested: i64) -> i64 {
    let cap = pool_size_at_start.saturating_mul(BREAKER_CAP_PERCENT) / 100;
    let remaining = (cap - cumulative_deleted).max(0);
    requested.min(remaining)
}

/// Reserves budget for up to `requested` deletions in the current (or a freshly-started)
/// backlog-drain episode. `INSERT ... ON CONFLICT DO UPDATE` on the singleton row means this
/// read-decide-write is one atomic unit: a concurrent replica's own call blocks on this row
/// until this transaction commits, so they converge on one shared baseline/count instead of
/// each computing and overwriting the other's view. If the persisted row is stale (no
/// backlog batch has touched it in `BREAKER_EPISODE_STALE_SECS`), this starts a fresh
/// episode: the pool size is re-measured now and cumulative deletions reset to zero.
async fn reserve_breaker_budget(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    inactive_days: i32,
    requested: i64,
) -> Result<i64, sqlx::Error> {
    // Same eligibility predicate as phase 1/2, unfiltered by LIMIT -- this is the "eligible
    // pool size" the percentage cap is measured against. Computed on every call (even when
    // the upsert below ends up NOT resetting, so this value is thrown away) rather than
    // conditionally -- this runs at most every BACKLOG_POLL_MS (5s), not per-row, so the
    // extra COUNT is cheap relative to that cadence, and it keeps the SQL simple.
    let pool_size = sqlx::query!(
        r#"
        SELECT COUNT(*) as "count!" FROM users u
         WHERE u.is_lawyer = true
           AND u.is_super_admin = false
           AND u.is_tech_admin = false
           AND u.is_head_tech_admin = false
           AND u.is_paralegal = false
           AND u.previously_approved = false
           AND u.approval_status IN ('pending', 'rejected')
           AND GREATEST(u.created_at, COALESCE(u.last_login_at, u.created_at))
                 < NOW() - make_interval(days => $1::int)
        "#,
        inactive_days
    )
    .fetch_one(&mut **tx)
    .await?
    .count;

    let episode = sqlx::query!(
        r#"
        INSERT INTO lawyer_cleanup_breaker_episode (id, pool_size_at_start, cumulative_deleted, updated_at)
        VALUES (1, $1, 0, NOW())
        ON CONFLICT (id) DO UPDATE
           SET pool_size_at_start = CASE
                 WHEN lawyer_cleanup_breaker_episode.updated_at < NOW() - make_interval(secs => $2::int)
                 THEN EXCLUDED.pool_size_at_start
                 ELSE lawyer_cleanup_breaker_episode.pool_size_at_start
               END,
               cumulative_deleted = CASE
                 WHEN lawyer_cleanup_breaker_episode.updated_at < NOW() - make_interval(secs => $2::int)
                 THEN 0
                 ELSE lawyer_cleanup_breaker_episode.cumulative_deleted
               END,
               updated_at = NOW()
         RETURNING pool_size_at_start, cumulative_deleted
        "#,
        pool_size,
        BREAKER_EPISODE_STALE_SECS as i32
    )
    .fetch_one(&mut **tx)
    .await?;

    let allowed = breaker_allowed(
        episode.pool_size_at_start,
        episode.cumulative_deleted,
        requested,
    );

    if allowed > 0 {
        sqlx::query!(
            "UPDATE lawyer_cleanup_breaker_episode SET cumulative_deleted = cumulative_deleted + $1, updated_at = NOW() WHERE id = 1",
            allowed
        )
        .execute(&mut **tx)
        .await?;
    }

    Ok(allowed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn breaker_allows_up_to_cap() {
        // 200-row pool at episode start -> 20% cap = 40.
        assert_eq!(breaker_allowed(200, 0, 200), 40);
    }

    #[test]
    fn breaker_allows_remaining_budget_only() {
        assert_eq!(breaker_allowed(200, 30, 200), 10);
    }

    #[test]
    fn breaker_blocks_once_cap_spent() {
        assert_eq!(breaker_allowed(200, 40, 200), 0);
        assert_eq!(breaker_allowed(200, 999, 200), 0); // never negative even if over-spent
    }

    #[test]
    fn breaker_never_exceeds_requested() {
        // Plenty of budget left, but only 3 candidates requested this sweep.
        assert_eq!(breaker_allowed(10_000, 0, 3), 3);
    }

    #[test]
    fn breaker_cap_floors_for_non_round_pools() {
        // floor(201 * 0.20) = 40, not rounded up to 40.2 -> 41.
        assert_eq!(breaker_allowed(201, 0, 500), 40);
    }

    #[test]
    fn breaker_cap_never_zero_for_a_full_batch_pool() {
        // Sanity check on the design invariant relied on in `sweep()`: the breaker only
        // ever engages when pool_size_at_start >= BATCH_LIMIT, so the cap can never round
        // down to zero and permanently block a legitimate backlog drain.
        assert!(breaker_allowed(BATCH_LIMIT, 0, BATCH_LIMIT) > 0);
    }
}
