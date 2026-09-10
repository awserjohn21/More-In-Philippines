//! Background sweeper that erases consultation documents (`api::session_documents`).
//!
//! An application sweep rather than a bucket lifecycle rule: a rule deletes bytes behind the
//! database's back, after which a download presents a row whose object 404s. Two passes, both
//! ending in real deletion — there is no self-service recovery UI here, so unlike
//! `attachment_lifecycle` there is nothing between "swept" and "gone".
//!
//! - **Grace**: a row soft-deleted (`deleted_at`) longer ago than `..._DELETE_GRACE_SECS` is
//!   erased. The soft delete exists so destroying a contract on a mis-click is reversible for
//!   a while; this ends that window.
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

/// Mis-click recovery only, so it is the shorter of the two by design: 30 days.
const DEFAULT_DELETE_GRACE_SECS: i64 = 30 * 24 * 3600;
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
    pub fn resolve(poll_ms: Option<&str>, grace: Option<&str>, retention: Option<&str>) -> Self {
        fn parse<T: std::str::FromStr>(value: Option<&str>, default: T) -> T {
            value.and_then(|v| v.parse().ok()).unwrap_or(default)
        }
        Self {
            poll_ms: parse(poll_ms, DEFAULT_POLL_MS),
            delete_grace_secs: parse(grace, DEFAULT_DELETE_GRACE_SECS),
            retention_secs: parse(retention, DEFAULT_RETENTION_SECS),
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
}
