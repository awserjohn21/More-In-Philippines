//! Background sweeper implementing the chat-attachment file lifecycle (AD-101 Phase 6,
//! "Lifecycle mechanics"): a short active window, then lifecycle-withdrawal (recoverable via
//! `api/blossom.rs`'s self-service `restore_blob`), then permanent erasure.
//!
//! Two independent sweeps, both application-layer (never GCS soft delete -- its recovery
//! window caps at 90 days, short of the intended withdrawal-to-erasure hold, and lifecycle
//! rules can't purge soft-deleted objects anyway):
//!
//! - **Withdrawal**: a blob unaccessed for `ATTACHMENT_WITHDRAWAL_AFTER_SECS` gets `withdrawn_at`
//!   set. No storage call -- the object is untouched, `GET` just starts refusing it with
//!   `ATTACHMENT_WITHDRAWN`. "Unaccessed" is really *conversation dormancy*: `last_accessed_at` is
//!   bumped per-blob by `get_blob`/`restore_blob`, but primarily for the whole conversation at
//!   once by `api::blossom::touch_conversation_blobs` when a participant opens it. Keying on the
//!   conversation is deliberate -- `AttachmentBubble` decrypts images and videos eagerly on render
//!   (a URL-leak-hardening decision) while documents only fetch on an explicit download, so a
//!   purely per-blob clock would expire a PDF while an equally-relevant photo in the same thread
//!   kept resetting itself on scroll-past.
//! - **Erasure**: a blob withdrawn for `ATTACHMENT_ERASURE_AFTER_SECS` gets its storage object
//!   permanently deleted and its `blobs` row removed. This is real, irreversible deletion --
//!   once erased, restoring is no longer possible.
//!
//! Both durations and the poll interval are env-tunable specifically so a real end-to-end
//! withdraw -> restore -> erase cycle can be exercised in one sitting during testing, rather
//! than only provable against a real calendar. Defaults are the real 7-day / 6-month intent;
//! do not lower them in a deployed environment's config.

use chrono::{DateTime, Duration, Utc};
use sqlx::PgPool;
use std::sync::OnceLock;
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

/// The lifecycle durations, resolved from env once per process.
///
/// Public specifically so the API layer (`api::blossom::list_conversation_attachments`) reads the
/// *same* numbers this worker sweeps on: the recovery panel's "expires in N days" must never
/// disagree with the clock that actually withdraws the file, and since these are env-tunable the
/// frontend cannot safely hardcode the 7-day / 6-month defaults.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LifecycleConfig {
    pub withdrawal_after_secs: i64,
    pub erasure_after_secs: i64,
    pub poll_ms: u64,
}

impl LifecycleConfig {
    /// Pure resolution from raw string values, split out from the env read so unit tests can
    /// exercise parse/fallback behaviour without mutating (and racing on) process env.
    pub fn resolve(poll_ms: Option<&str>, withdrawal: Option<&str>, erasure: Option<&str>) -> Self {
        fn parse<T: std::str::FromStr>(value: Option<&str>, default: T) -> T {
            value.and_then(|v| v.parse().ok()).unwrap_or(default)
        }
        Self {
            poll_ms: parse(poll_ms, DEFAULT_POLL_MS),
            withdrawal_after_secs: parse(withdrawal, DEFAULT_WITHDRAWAL_AFTER_SECS),
            erasure_after_secs: parse(erasure, DEFAULT_ERASURE_AFTER_SECS),
        }
    }

    fn from_env() -> Self {
        let get = |key: &str| std::env::var(key).ok();
        Self::resolve(
            get("ATTACHMENT_LIFECYCLE_POLL_MS").as_deref(),
            get("ATTACHMENT_WITHDRAWAL_AFTER_SECS").as_deref(),
            get("ATTACHMENT_ERASURE_AFTER_SECS").as_deref(),
        )
    }

    /// `(withdraws_at, erases_at)` for one blob, for the recovery panel's countdown. Exactly one
    /// is `Some` at any time: a live blob has a projected withdrawal and no erasure date; a
    /// withdrawn one has the reverse.
    pub fn projected_dates(
        &self,
        withdrawn_at: Option<DateTime<Utc>>,
        last_accessed_at: DateTime<Utc>,
    ) -> (Option<DateTime<Utc>>, Option<DateTime<Utc>>) {
        match withdrawn_at {
            None => (
                Some(last_accessed_at + Duration::seconds(self.withdrawal_after_secs)),
                None,
            ),
            Some(withdrawn) => (
                None,
                Some(withdrawn + Duration::seconds(self.erasure_after_secs)),
            ),
        }
    }
}

/// Process-wide lifecycle config, resolved on first use.
///
/// `OnceLock` rather than a `web::Data<LifecycleConfig>` registered in `main.rs`: the value is
/// immutable and process-wide, so threading it through Actix's extractors would add an
/// `.app_data` line and a fourth handler parameter for no gain.
pub fn lifecycle_config() -> LifecycleConfig {
    static CONFIG: OnceLock<LifecycleConfig> = OnceLock::new();
    *CONFIG.get_or_init(LifecycleConfig::from_env)
}

/// Starts the attachment lifecycle sweeper. Always runs (unlike e.g. the screening workers,
/// there's no external credential this depends on) -- withdrawal/erasure are pure DB + our own
/// storage operations.
pub fn start_attachment_lifecycle_worker(pool: PgPool) {
    let cfg = lifecycle_config();

    info!(
        poll_ms = cfg.poll_ms,
        withdrawal_after_secs = cfg.withdrawal_after_secs,
        erasure_after_secs = cfg.erasure_after_secs,
        "[attachment_lifecycle] worker starting"
    );

    tokio::spawn(async move {
        loop {
            withdraw_stale(&pool, cfg.withdrawal_after_secs).await;
            erase_withdrawn(&pool, cfg.erasure_after_secs).await;
            tokio::time::sleep(std::time::Duration::from_millis(cfg.poll_ms)).await;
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
        log_event(
            pool,
            LogEventParams {
                category: "attachment",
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
                category: "attachment",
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_defaults_when_all_env_absent() {
        let cfg = LifecycleConfig::resolve(None, None, None);
        assert_eq!(cfg.poll_ms, DEFAULT_POLL_MS);
        assert_eq!(cfg.withdrawal_after_secs, DEFAULT_WITHDRAWAL_AFTER_SECS);
        assert_eq!(cfg.erasure_after_secs, DEFAULT_ERASURE_AFTER_SECS);
    }

    #[test]
    fn resolve_falls_back_on_empty_string() {
        // This is what `docker-compose.yaml`'s `${VAR:-}` produces when the var is unset --
        // an empty string, not a missing key. `"".parse()` fails for both i64 and u64, so the
        // fallback must trigger exactly like the `None` case above.
        let cfg = LifecycleConfig::resolve(Some(""), Some(""), Some(""));
        assert_eq!(cfg.poll_ms, DEFAULT_POLL_MS);
        assert_eq!(cfg.withdrawal_after_secs, DEFAULT_WITHDRAWAL_AFTER_SECS);
        assert_eq!(cfg.erasure_after_secs, DEFAULT_ERASURE_AFTER_SECS);
    }

    #[test]
    fn resolve_falls_back_on_garbage() {
        let cfg = LifecycleConfig::resolve(Some("abc"), Some("not-a-number"), Some("-"));
        assert_eq!(cfg.poll_ms, DEFAULT_POLL_MS);
        assert_eq!(cfg.withdrawal_after_secs, DEFAULT_WITHDRAWAL_AFTER_SECS);
        assert_eq!(cfg.erasure_after_secs, DEFAULT_ERASURE_AFTER_SECS);
    }

    #[test]
    fn resolve_parses_valid_values() {
        let cfg = LifecycleConfig::resolve(Some("2000"), Some("20"), Some("40"));
        assert_eq!(cfg.poll_ms, 2000);
        assert_eq!(cfg.withdrawal_after_secs, 20);
        assert_eq!(cfg.erasure_after_secs, 40);
    }

    #[test]
    fn projected_dates_for_a_live_blob() {
        let cfg = LifecycleConfig::resolve(None, Some("604800"), Some("15724800"));
        let last_accessed = Utc::now();
        let (withdraws_at, erases_at) = cfg.projected_dates(None, last_accessed);
        assert_eq!(
            withdraws_at,
            Some(last_accessed + Duration::seconds(604800))
        );
        assert_eq!(erases_at, None);
    }

    #[test]
    fn projected_dates_for_a_withdrawn_blob() {
        let cfg = LifecycleConfig::resolve(None, Some("604800"), Some("15724800"));
        let last_accessed = Utc::now() - Duration::days(10);
        let withdrawn_at = Utc::now() - Duration::days(2);
        let (withdraws_at, erases_at) = cfg.projected_dates(Some(withdrawn_at), last_accessed);
        assert_eq!(withdraws_at, None);
        assert_eq!(erases_at, Some(withdrawn_at + Duration::seconds(15724800)));
    }
}
