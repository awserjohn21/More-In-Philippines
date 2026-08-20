//! Background sweeper implementing the chat-attachment file lifecycle (AD-101 Phase 6,
//! "Lifecycle mechanics"): a short active window, then lifecycle-withdrawal (recoverable via
//! `api/blossom.rs`'s self-service `restore_blob`), then permanent erasure.
//!
//! Two independent sweeps, both application-layer (never GCS soft delete -- its recovery
//! window caps at 90 days, short of the intended withdrawal-to-erasure hold, and lifecycle
//! rules can't purge soft-deleted objects anyway):
//!
//! - **Withdrawal**: a blob unaccessed (see `last_accessed_at`, bumped by `get_blob`/
//!   `restore_blob`) for `ATTACHMENT_WITHDRAWAL_AFTER_SECS` gets `withdrawn_at` set. No storage
//!   call -- the object is untouched, `GET` just starts refusing it with `ATTACHMENT_WITHDRAWN`.
//! - **Erasure**: a blob withdrawn for `ATTACHMENT_ERASURE_AFTER_SECS` gets its storage object
//!   permanently deleted and its `blobs` row removed. This is real, irreversible deletion --
//!   once erased, restoring is no longer possible.
//!
//! Both durations and the poll interval are env-tunable specifically so a real end-to-end
//! withdraw -> restore -> erase cycle can be exercised in one sitting during testing, rather
//! than only provable against a real calendar. Defaults are the real 7-day / 6-month intent;
//! do not lower them in a deployed environment's config.

use sqlx::PgPool;
use tracing::{error, info, warn};

use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::blossom_store;

/// Real intent (AD-101 Phase 6): withdraw after 7 days of no access.
const DEFAULT_WITHDRAWAL_AFTER_SECS: i64 = 7 * 24 * 3600;
/// Real intent: erase 6 months (approximated as 182 days) after withdrawal.
const DEFAULT_ERASURE_AFTER_SECS: i64 = 182 * 24 * 3600;
/// Real intent: sweep once an hour -- frequent enough that the 7-day/6-month numbers are
/// meaningful, infrequent enough not to matter for load.
const DEFAULT_POLL_MS: u64 = 3_600_000;
/// Caps how many rows one sweep acts on, so a backlog (e.g. after this worker was down for a
/// while) can't produce one enormous transaction-free burst of storage deletes.
const BATCH: i64 = 100;

fn env_u64(key: &str, default: u64) -> u64 {
    std::env::var(key)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default)
}

fn env_i64(key: &str, default: i64) -> i64 {
    std::env::var(key)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default)
}

/// Starts the attachment lifecycle sweeper. Always runs (unlike e.g. the screening workers,
/// there's no external credential this depends on) -- withdrawal/erasure are pure DB + our own
/// storage operations.
pub fn start_attachment_lifecycle_worker(pool: PgPool) {
    let poll_ms = env_u64("ATTACHMENT_LIFECYCLE_POLL_MS", DEFAULT_POLL_MS);
    let withdrawal_after_secs = env_i64(
        "ATTACHMENT_WITHDRAWAL_AFTER_SECS",
        DEFAULT_WITHDRAWAL_AFTER_SECS,
    );
    let erasure_after_secs = env_i64("ATTACHMENT_ERASURE_AFTER_SECS", DEFAULT_ERASURE_AFTER_SECS);

    info!(
        poll_ms,
        withdrawal_after_secs, erasure_after_secs, "[attachment_lifecycle] worker starting"
    );

    tokio::spawn(async move {
        loop {
            withdraw_stale(&pool, withdrawal_after_secs).await;
            erase_withdrawn(&pool, erasure_after_secs).await;
            tokio::time::sleep(std::time::Duration::from_millis(poll_ms)).await;
        }
    });
}

#[derive(sqlx::FromRow)]
struct WithdrawnRow {
    sha256: String,
    uploader_user_id: i32,
}

/// Sweep 1: withdraw every live blob unaccessed for longer than `withdrawal_after_secs`.
/// Storage is untouched -- this only flips a DB flag.
async fn withdraw_stale(pool: &PgPool, withdrawal_after_secs: i64) {
    let rows = match sqlx::query_as::<_, WithdrawnRow>(
        "UPDATE blobs
         SET withdrawn_at = now()
         WHERE withdrawn_at IS NULL
           AND last_accessed_at < now() - ($1 || ' seconds')::interval
         RETURNING sha256, uploader_user_id",
    )
    .bind(withdrawal_after_secs.to_string())
    .fetch_all(pool)
    .await
    {
        Ok(rows) => rows,
        Err(e) => {
            error!(error = ?e, "[attachment_lifecycle] withdrawal sweep query failed");
            return;
        }
    };

    if rows.is_empty() {
        return;
    }

    info!(
        count = rows.len(),
        "[attachment_lifecycle] withdrew stale attachments"
    );
    for row in rows {
        // See `restore_blob`'s own comment for why this is logged under "other" rather than a
        // dedicated category: that would need the audit_logs CHECK constraint updated in both
        // the migration and dump.sql, not worth it yet for one worker's two event types.
        log_event(
            pool,
            LogEventParams {
                category: "other",
                event_type: "attachment.withdrawn",
                severity: "info",
                actor_user_id: Some(row.uploader_user_id),
                actor_npub: None,
                actor_role: None,
                message: "Chat attachment lifecycle-withdrawn after inactivity",
                details: Some(serde_json::json!({ "sha256": row.sha256 })),
            },
        )
        .await;
    }
}

#[derive(sqlx::FromRow)]
struct ErasableRow {
    sha256: String,
    uploader_user_id: i32,
}

/// Sweep 2: permanently erase every blob withdrawn for longer than `erasure_after_secs`.
/// Deletes the storage object first, then the `blobs` row -- if the storage delete fails, the
/// row survives so the next sweep retries rather than leaking an orphaned object with no
/// tracking row at all.
async fn erase_withdrawn(pool: &PgPool, erasure_after_secs: i64) {
    let rows = match sqlx::query_as::<_, ErasableRow>(
        "SELECT sha256, uploader_user_id FROM blobs
         WHERE withdrawn_at IS NOT NULL
           AND withdrawn_at < now() - ($1 || ' seconds')::interval
         LIMIT $2",
    )
    .bind(erasure_after_secs.to_string())
    .bind(BATCH)
    .fetch_all(pool)
    .await
    {
        Ok(rows) => rows,
        Err(e) => {
            error!(error = ?e, "[attachment_lifecycle] erasure sweep query failed");
            return;
        }
    };

    if rows.is_empty() {
        return;
    }

    info!(
        count = rows.len(),
        "[attachment_lifecycle] erasing withdrawn attachments"
    );
    for row in rows {
        if let Err(e) = blossom_store::delete_blob(&row.sha256).await {
            warn!(
                error = ?e,
                sha256 = %row.sha256,
                "[attachment_lifecycle] failed to delete blob from storage, will retry next sweep"
            );
            continue;
        }

        if let Err(e) = sqlx::query!("DELETE FROM blobs WHERE sha256 = $1", row.sha256)
            .execute(pool)
            .await
        {
            error!(
                error = ?e,
                sha256 = %row.sha256,
                "[attachment_lifecycle] storage object erased but failed to delete its blobs row"
            );
            continue;
        }

        log_event(
            pool,
            LogEventParams {
                category: "other",
                event_type: "attachment.erased",
                severity: "info",
                actor_user_id: Some(row.uploader_user_id),
                actor_npub: None,
                actor_role: None,
                message: "Chat attachment permanently erased at end of lifecycle hold",
                details: Some(serde_json::json!({ "sha256": row.sha256 })),
            },
        )
        .await;
    }
}
