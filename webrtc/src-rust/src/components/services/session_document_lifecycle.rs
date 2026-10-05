//! Lifecycle for consultation documents (`api::session_documents`).
//!
//! Two stages, because the storage bucket enforces a retention policy and a delete before it
//! expires is refused outright (`RetentionPolicyNotMet`):
//!
//!   1. **Withdrawal, at session end.** `withdraw_ended_session` soft-deletes every document of
//!      the session that just ended. `deleted_at` is what every read path filters on, so access
//!      ends the moment the consultation does.
//!   2. **Erasure, on the schedule the bucket permits.** The timed passes below delete the
//!      storage object and then the row, once the retention window has elapsed.
//!
//! Access ending and bytes being destroyed are therefore different moments, and saying
//! otherwise to a participant would describe a system this is not.
//!
//! An application sweep rather than a bucket lifecycle rule: a rule deletes bytes behind the
//! database's back, after which a download presents a row whose object 404s.
//!
//! - **Grace**: a row soft-deleted longer ago than `..._DELETE_GRACE_SECS` is erased.
//! - **Retention**: a row older than `..._RETENTION_SECS` is erased whatever its state.
//!
//! Both erase the storage object *before* the row, so a storage failure leaves a row the next
//! sweep retries rather than bytes nothing tracks.
//!
//! This satisfies OWASP ASVS 5.0 **14.2.7** (4.0.3 **8.3.8**): sensitive data subject to a
//! retention classification, "deleted automatically, on a defined schedule". ASVS mandates the
//! schedule, never a duration — the numbers below come from the classification (privileged
//! client documents), so they are the one part an operator must confirm rather than inherit.
//! The matching read-side control, ASVS **14.3.2**, is the `no-store` on the download response
//! in `api::session_documents`.

use sqlx::PgPool;
use std::sync::OnceLock;
use tracing::{error, info, warn};

use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::session_doc_store;

/// Set above the documents bucket's own retention window (~186 days), not by recovery appetite.
///
/// A shorter grace does not delete anything sooner — the bucket refuses the delete until its
/// policy expires — it just means the sweep attempts and fails every hour for months. One short
/// run at a 1-second grace produced 262 `RetentionPolicyNotMet` warnings. Waiting until the
/// delete can actually succeed is the same outcome without the noise.
///
/// Raise this if the bucket's policy is raised; the two are a pair.
const DEFAULT_DELETE_GRACE_SECS: i64 = 200 * 24 * 3600;
/// Outer horizon, 2 years. Must stay at or above the file-retention duty the practice is
/// under — minimisation cannot delete a document a lawyer is still obliged to hold.
const DEFAULT_RETENTION_SECS: i64 = 730 * 24 * 3600;
/// Hourly, like the attachment sweeper — the durations are in days, so nothing finer matters.
const DEFAULT_POLL_MS: u64 = 3_600_000;
/// Caps one sweep, so a backlog can't become a single unbounded burst of storage deletes.
const BATCH: i64 = 100;

/// Otherwise retention would sweep every row before its grace window could ever expire.
const _: () = assert!(DEFAULT_DELETE_GRACE_SECS < DEFAULT_RETENTION_SECS);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SessionDocumentLifecycleConfig {
    pub delete_grace_secs: i64,
    pub retention_secs: i64,
    pub poll_ms: u64,
}

impl SessionDocumentLifecycleConfig {
    /// Pure, split from the env read so tests need not mutate (and race on) process env.
    ///
    /// Every value is validated, not merely parsed. Both passes here end in real deletion with
    /// nothing between "swept" and "gone", so a bad duration is not a tuning mistake — it is
    /// irreversible loss of every privileged document in the table, from one mistyped variable.
    pub fn resolve(poll_ms: Option<&str>, grace: Option<&str>, retention: Option<&str>) -> Self {
        fn parse<T: std::str::FromStr>(value: Option<&str>, default: T) -> T {
            value.and_then(|v| v.parse().ok()).unwrap_or(default)
        }

        // A zero or negative duration inverts the SQL: `created_at < now() - ('-100 seconds')`
        // is `created_at < now() + 100s`, and zero is `created_at < now()` — both match EVERY
        // row on the first sweep. `-100` parses as a perfectly good i64, so the parse-or-default
        // above cannot catch it; only a range check can.
        fn positive(value: i64, default: i64, key: &str) -> i64 {
            if value > 0 {
                return value;
            }
            warn!(
                key,
                value, default, "[session_document_lifecycle] non-positive duration ignored"
            );
            default
        }

        let mut delete_grace_secs = positive(
            parse(grace, DEFAULT_DELETE_GRACE_SECS),
            DEFAULT_DELETE_GRACE_SECS,
            "SESSION_DOCUMENT_DELETE_GRACE_SECS",
        );
        let mut retention_secs = positive(
            parse(retention, DEFAULT_RETENTION_SECS),
            DEFAULT_RETENTION_SECS,
            "SESSION_DOCUMENT_RETENTION_SECS",
        );

        // The compile-time assert below covers the defaults only. An operator can still invert
        // them, and retention would then erase rows before their grace window could ever
        // matter — the exact failure that assert exists to prevent. Fall back to both defaults
        // rather than picking one, since which of the two was intended is unknowable here.
        if delete_grace_secs >= retention_secs {
            warn!(
                delete_grace_secs,
                retention_secs,
                "[session_document_lifecycle] grace >= retention, using defaults for both"
            );
            delete_grace_secs = DEFAULT_DELETE_GRACE_SECS;
            retention_secs = DEFAULT_RETENTION_SECS;
        }

        // A zero poll would spin the sweep against the database with no delay at all.
        let poll_ms = parse(poll_ms, DEFAULT_POLL_MS).max(1_000);

        Self {
            poll_ms,
            delete_grace_secs,
            retention_secs,
        }
    }

    fn from_env() -> Self {
        let get = |key: &str| std::env::var(key).ok();
        Self::resolve(
            get("SESSION_DOCUMENT_LIFECYCLE_POLL_MS").as_deref(),
            get("SESSION_DOCUMENT_DELETE_GRACE_SECS").as_deref(),
            get("SESSION_DOCUMENT_RETENTION_SECS").as_deref(),
        )
    }
}

pub fn session_document_lifecycle_config() -> SessionDocumentLifecycleConfig {
    static CONFIG: OnceLock<SessionDocumentLifecycleConfig> = OnceLock::new();
    *CONFIG.get_or_init(SessionDocumentLifecycleConfig::from_env)
}

/// Always runs: this depends on nothing but the database and our own storage layer.
pub fn start_session_document_lifecycle_worker(pool: PgPool) {
    let cfg = session_document_lifecycle_config();

    info!(
        poll_ms = cfg.poll_ms,
        delete_grace_secs = cfg.delete_grace_secs,
        retention_secs = cfg.retention_secs,
        "[session_document_lifecycle] worker starting"
    );

    tokio::spawn(async move {
        loop {
            erase_soft_deleted(&pool, cfg.delete_grace_secs).await;
            erase_expired(&pool, cfg.retention_secs).await;
            tokio::time::sleep(std::time::Duration::from_millis(cfg.poll_ms)).await;
        }
    });
}

#[derive(sqlx::FromRow)]
struct ErasableRow {
    id: i64,
    room_id: i32,
    file_key: String,
    filename: String,
    uploader_user_id: i32,
}

/// Pass 1: soft-deleted longer ago than the grace window.
async fn erase_soft_deleted(pool: &PgPool, delete_grace_secs: i64) {
    let rows = match sqlx::query_as::<_, ErasableRow>(
        "SELECT id, room_id, file_key, filename, uploader_user_id
           FROM public.session_documents
          WHERE deleted_at IS NOT NULL
            AND deleted_at < now() - ($1 || ' seconds')::interval
          LIMIT $2",
    )
    .bind(delete_grace_secs.to_string())
    .bind(BATCH)
    .fetch_all(pool)
    .await
    {
        Ok(rows) => rows,
        Err(e) => {
            error!(error = ?e, "[session_document_lifecycle] soft-delete sweep query failed");
            return;
        }
    };

    erase_all(
        pool,
        rows,
        "session_document.erased_after_delete",
        "Consultation document erased after its soft-delete grace window",
    )
    .await;
}

/// Pass 2: past the retention horizon, soft-deleted or not.
async fn erase_expired(pool: &PgPool, retention_secs: i64) {
    let rows = match sqlx::query_as::<_, ErasableRow>(
        "SELECT id, room_id, file_key, filename, uploader_user_id
           FROM public.session_documents
          WHERE created_at < now() - ($1 || ' seconds')::interval
          LIMIT $2",
    )
    .bind(retention_secs.to_string())
    .bind(BATCH)
    .fetch_all(pool)
    .await
    {
        Ok(rows) => rows,
        Err(e) => {
            error!(error = ?e, "[session_document_lifecycle] retention sweep query failed");
            return;
        }
    };

    erase_all(
        pool,
        rows,
        "session_document.erased_at_retention",
        "Consultation document erased at the retention horizon",
    )
    .await;
}

/// Withdraw every document belonging to a session that has already ended, called from
/// `end_session_for_room` once the epoch bump has landed.
///
/// **Withdrawn, not erased.** The documents bucket enforces a retention policy — a delete
/// before it expires is refused with `RetentionPolicyNotMet`, so erasing here is not something
/// the storage layer permits however the application asks. Soft-deleting instead makes the
/// documents unreachable the moment the consultation ends (`deleted_at` is what every read
/// path filters on), and leaves the bytes to `erase_soft_deleted` once retention allows.
///
/// That split is the honest one: access ends immediately, destruction happens on the schedule
/// the bucket enforces. Anything that tells a participant the documents are "erased" at session
/// end is describing a system this one is not.
///
/// "Ended" is expressed as `session_epoch < the room's current epoch` rather than as a list of
/// ids: the bump is the single fact that defines a session being over, so a withdrawal that
/// failed or was interrupted is simply retried by the next session's end, with no bookkeeping
/// of its own. It also catches documents from sessions that ended before this existed.
///
/// One statement, not a batched loop: this sets a column rather than deleting storage objects,
/// so there is no per-object work to pace and nothing to cap.
pub async fn withdraw_ended_session(pool: &PgPool, room_id: i32) {
    let result = sqlx::query(
        "UPDATE public.session_documents
            SET deleted_at = now()
          WHERE room_id = $1
            AND deleted_at IS NULL
            AND session_epoch < (SELECT session_epoch FROM public.rooms WHERE room_id = $1)",
    )
    .bind(room_id)
    .execute(pool)
    .await;

    match result {
        Ok(done) if done.rows_affected() > 0 => {
            info!(
                room_id,
                withdrawn = done.rows_affected(),
                "[session_document_lifecycle] documents withdrawn at session end"
            );
            log_event(
                pool,
                LogEventParams {
                    category: "session",
                    event_type: "session_document.withdrawn_at_session_end",
                    severity: "info",
                    actor_user_id: None,
                    actor_npub: None,
                    actor_role: None,
                    message: "Consultation documents withdrawn when the session ended",
                    details: Some(serde_json::json!({
                        "room_id": room_id,
                        "withdrawn": done.rows_affected(),
                    })),
                },
            )
            .await;
        }
        Ok(_) => {}
        Err(e) => {
            error!(error = ?e, room_id, "[session_document_lifecycle] end-of-session withdrawal failed");
        }
    }
}

/// Object first, then the row: the reverse orphans bytes that nothing can ever find again.
async fn erase_all(pool: &PgPool, rows: Vec<ErasableRow>, event_type: &str, message: &str) {
    if rows.is_empty() {
        return;
    }

    info!(
        count = rows.len(),
        event_type, "[session_document_lifecycle] erasing consultation documents"
    );

    for row in rows {
        if let Err(e) = session_doc_store::delete(&row.file_key).await {
            warn!(
                error = ?e,
                file_key = %row.file_key,
                "[session_document_lifecycle] storage delete failed, will retry next sweep"
            );
            continue;
        }

        if let Err(e) = sqlx::query("DELETE FROM public.session_documents WHERE id = $1")
            .bind(row.id)
            .execute(pool)
            .await
        {
            error!(
                error = ?e,
                file_key = %row.file_key,
                "[session_document_lifecycle] object erased but its row survived"
            );
            continue;
        }

        log_event(
            pool,
            LogEventParams {
                category: "session",
                event_type,
                severity: "info",
                actor_user_id: Some(row.uploader_user_id),
                actor_npub: None,
                actor_role: None,
                message,
                details: Some(serde_json::json!({
                    "room_id": row.room_id,
                    "file_key": row.file_key,
                    "filename": row.filename,
                })),
            },
        )
        .await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_defaults_when_all_env_absent() {
        let cfg = SessionDocumentLifecycleConfig::resolve(None, None, None);
        assert_eq!(cfg.poll_ms, DEFAULT_POLL_MS);
        assert_eq!(cfg.delete_grace_secs, DEFAULT_DELETE_GRACE_SECS);
        assert_eq!(cfg.retention_secs, DEFAULT_RETENTION_SECS);
    }

    #[test]
    fn resolve_falls_back_on_empty_string() {
        // `${VAR:-}` in docker-compose.yaml yields an empty string, not a missing key.
        let cfg = SessionDocumentLifecycleConfig::resolve(Some(""), Some(""), Some(""));
        assert_eq!(cfg.poll_ms, DEFAULT_POLL_MS);
        assert_eq!(cfg.delete_grace_secs, DEFAULT_DELETE_GRACE_SECS);
        assert_eq!(cfg.retention_secs, DEFAULT_RETENTION_SECS);
    }

    #[test]
    fn resolve_falls_back_on_garbage() {
        let cfg = SessionDocumentLifecycleConfig::resolve(Some("abc"), Some("-"), Some("later"));
        assert_eq!(cfg.poll_ms, DEFAULT_POLL_MS);
        assert_eq!(cfg.delete_grace_secs, DEFAULT_DELETE_GRACE_SECS);
        assert_eq!(cfg.retention_secs, DEFAULT_RETENTION_SECS);
    }

    #[test]
    fn resolve_parses_valid_values() {
        let cfg = SessionDocumentLifecycleConfig::resolve(Some("5000"), Some("60"), Some("120"));
        assert_eq!(cfg.poll_ms, 5000);
        assert_eq!(cfg.delete_grace_secs, 60);
        assert_eq!(cfg.retention_secs, 120);
    }

    #[test]
    fn a_negative_duration_cannot_reach_the_sweep() {
        // `-100` parses as a valid i64, so parse-or-default cannot catch it. In SQL it becomes
        // `created_at < now() - ('-100 seconds')::interval`, i.e. `now() + 100s`, which matches
        // every row — one mistyped variable erasing the whole table on the first sweep, with no
        // recovery path. This is the reason `resolve` range-checks rather than only parsing.
        let cfg = SessionDocumentLifecycleConfig::resolve(None, Some("-100"), Some("-100"));
        assert_eq!(cfg.delete_grace_secs, DEFAULT_DELETE_GRACE_SECS);
        assert_eq!(cfg.retention_secs, DEFAULT_RETENTION_SECS);
    }

    #[test]
    fn a_zero_duration_cannot_reach_the_sweep() {
        // `created_at < now() - '0 seconds'` is `created_at < now()` — every row already created.
        let cfg = SessionDocumentLifecycleConfig::resolve(None, Some("0"), Some("0"));
        assert_eq!(cfg.delete_grace_secs, DEFAULT_DELETE_GRACE_SECS);
        assert_eq!(cfg.retention_secs, DEFAULT_RETENTION_SECS);
    }

    #[test]
    fn grace_is_never_allowed_to_reach_or_pass_retention() {
        // Otherwise retention erases rows before their grace window could ever matter — the
        // invariant the compile-time assert states, which only ever covered the defaults.
        let inverted = SessionDocumentLifecycleConfig::resolve(None, Some("900"), Some("60"));
        assert_eq!(inverted.delete_grace_secs, DEFAULT_DELETE_GRACE_SECS);
        assert_eq!(inverted.retention_secs, DEFAULT_RETENTION_SECS);

        let equal = SessionDocumentLifecycleConfig::resolve(None, Some("60"), Some("60"));
        assert_eq!(equal.delete_grace_secs, DEFAULT_DELETE_GRACE_SECS);
        assert_eq!(equal.retention_secs, DEFAULT_RETENTION_SECS);
    }

    #[test]
    fn the_poll_never_becomes_a_busy_loop() {
        // Zero would sweep the database with no delay between passes.
        assert_eq!(
            SessionDocumentLifecycleConfig::resolve(Some("0"), None, None).poll_ms,
            1_000
        );
    }
}
