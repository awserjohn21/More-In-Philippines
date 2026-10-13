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
///
/// Withdrawal + erasure must stay at or above the storage bucket's own retention window: a
/// delete before that expires is refused with `RetentionPolicyNotMet`, and the sweep would
/// then retry hourly for months while the bytes sit exactly where they were. At the defaults
/// the pair is 7 + 182 = 189 days from upload, which clears the ~186-day policy — but only
/// just, so `DEFAULT_MIN_TOTAL_LIFETIME_SECS` below makes that a rule rather than a coincidence.
const DEFAULT_ERASURE_AFTER_SECS: i64 = 182 * 24 * 3600;
/// The floor the withdrawal + erasure pair must clear: the bucket's measured retention window
/// (~186 days from upload) plus a day's margin. Deliberately BELOW the 189-day default pair,
/// so the defaults pass through untouched and this only ever moves a short configured value.
/// Raise it if the bucket's policy is raised; they are a pair.
///
/// Itself tunable via `ATTACHMENT_MIN_LIFETIME_SECS`, because the durations above exist to be
/// shortened to seconds when exercising a full withdraw -> restore -> erase cycle locally. A
/// hard floor would make that untestable against a bucket that has no retention policy.
const DEFAULT_MIN_TOTAL_LIFETIME_SECS: i64 = 187 * 24 * 3600;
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
    /// Every value is validated, not merely parsed. The erasure sweep ends in real,
    /// irreversible deletion, so a bad duration is not a tuning mistake.
    pub fn resolve(
        poll_ms: Option<&str>,
        withdrawal: Option<&str>,
        erasure: Option<&str>,
        min_lifetime: Option<&str>,
    ) -> Self {
        fn parse<T: std::str::FromStr>(value: Option<&str>, default: T) -> T {
            value.and_then(|v| v.parse().ok()).unwrap_or(default)
        }

        // A zero or negative duration inverts the SQL: `withdrawn_at < now() - ('-100 seconds')`
        // is `withdrawn_at < now() + 100s`, and zero is `< now()` — both match EVERY row on the
        // first sweep. `-100` parses as a perfectly good i64, so parse-or-default cannot catch
        // it; only a range check can. This is the same defect `e727265` fixed in
        // `session_document_lifecycle`, which this module was left without.
        fn positive(value: i64, default: i64, key: &str) -> i64 {
            if value > 0 {
                return value;
            }
            warn!(
                key,
                value, default, "[attachment_lifecycle] non-positive duration ignored"
            );
            default
        }

        let withdrawal_after_secs = positive(
            parse(withdrawal, DEFAULT_WITHDRAWAL_AFTER_SECS),
            DEFAULT_WITHDRAWAL_AFTER_SECS,
            "ATTACHMENT_WITHDRAWAL_AFTER_SECS",
        );
        let mut erasure_after_secs = positive(
            parse(erasure, DEFAULT_ERASURE_AFTER_SECS),
            DEFAULT_ERASURE_AFTER_SECS,
            "ATTACHMENT_ERASURE_AFTER_SECS",
        );

        // Erasing earlier than the bucket permits does not delete anything sooner — the delete
        // is refused — it just means failing every sweep until the policy expires. Push the
        // erasure out rather than letting the pair sit below the floor.
        // Negative disables the floor outright, which is what a local cycle test wants.
        let min_total = parse(min_lifetime, DEFAULT_MIN_TOTAL_LIFETIME_SECS);
        if withdrawal_after_secs + erasure_after_secs < min_total {
            let adjusted = min_total - withdrawal_after_secs;
            warn!(
                withdrawal_after_secs,
                erasure_after_secs,
                adjusted,
                "[attachment_lifecycle] lifetime below the bucket's retention window, erasure deferred"
            );
            erasure_after_secs = adjusted;
        }

        Self {
            // A zero poll would spin the sweep against the database with no delay at all.
            poll_ms: parse(poll_ms, DEFAULT_POLL_MS).max(1_000),
            withdrawal_after_secs,
            erasure_after_secs,
        }
    }

    fn from_env() -> Self {
        let get = |key: &str| std::env::var(key).ok();
        Self::resolve(
            get("ATTACHMENT_LIFECYCLE_POLL_MS").as_deref(),
            get("ATTACHMENT_WITHDRAWAL_AFTER_SECS").as_deref(),
            get("ATTACHMENT_ERASURE_AFTER_SECS").as_deref(),
            get("ATTACHMENT_MIN_LIFETIME_SECS").as_deref(),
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

enum EraseOutcome {
    Erased,
    /// Restored, or already removed, between the sweep's SELECT and this row's turn.
    Skipped,
    StorageFailed(blossom_store::BlobStoreError),
}

/// Re-checks eligibility under a row lock, deletes the storage object, then the row. The lock is
/// what makes a concurrent `restore_withdrawn` wait and then find nothing to restore; without it a
/// restore could report success for a file this sweep goes on to erase.
async fn erase_one<F, Fut>(
    pool: &PgPool,
    sha256: &str,
    erasure_after_secs: i64,
    delete_object: F,
) -> Result<EraseOutcome, sqlx::Error>
where
    F: FnOnce() -> Fut,
    Fut: std::future::Future<Output = Result<(), blossom_store::BlobStoreError>>,
{
    let mut tx = pool.begin().await?;
    let still_eligible = sqlx::query_scalar::<_, i64>(
        "SELECT id FROM blobs
         WHERE sha256 = $1
           AND withdrawn_at IS NOT NULL
           AND withdrawn_at < now() - ($2 || ' seconds')::interval
         FOR UPDATE",
    )
    .bind(sha256)
    .bind(erasure_after_secs.to_string())
    .fetch_optional(&mut *tx)
    .await?;
    if still_eligible.is_none() {
        return Ok(EraseOutcome::Skipped);
    }

    if let Err(e) = delete_object().await {
        return Ok(EraseOutcome::StorageFailed(e));
    }

    sqlx::query("DELETE FROM blobs WHERE sha256 = $1")
        .bind(sha256)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(EraseOutcome::Erased)
}

/// Clears the withdrawal on a blob. `false` means there was nothing to restore: the row is gone
/// (erased) or was never withdrawn. Also bumps `last_accessed_at` -- otherwise the withdrawal
/// sweep would find the row "unaccessed" again on its very next pass and re-withdraw it.
pub async fn restore_withdrawn(pool: &PgPool, sha256: &str) -> Result<bool, sqlx::Error> {
    let result = sqlx::query(
        "UPDATE blobs SET withdrawn_at = NULL, last_accessed_at = now()
         WHERE sha256 = $1 AND withdrawn_at IS NOT NULL",
    )
    .bind(sha256)
    .execute(pool)
    .await?;
    Ok(result.rows_affected() > 0)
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
        match erase_one(pool, &row.sha256, erasure_after_secs, || {
            blossom_store::delete_blob(&row.sha256)
        })
        .await
        {
            Ok(EraseOutcome::Erased) => {}
            Ok(EraseOutcome::Skipped) => {
                info!(
                    sha256 = %row.sha256,
                    "[attachment_lifecycle] blob restored or gone since selection, not erasing"
                );
                continue;
            }
            Ok(EraseOutcome::StorageFailed(e)) => {
                warn!(
                    error = ?e,
                    sha256 = %row.sha256,
                    "[attachment_lifecycle] failed to delete blob from storage, will retry next sweep"
                );
                continue;
            }
            Err(e) => {
                error!(
                    error = ?e,
                    sha256 = %row.sha256,
                    "[attachment_lifecycle] erasure failed on the blobs row"
                );
                continue;
            }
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
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    async fn local_pool() -> PgPool {
        let url = std::env::var("DATABASE_URL").expect("DATABASE_URL for the ignored DB tests");
        PgPool::connect(&url).await.unwrap()
    }

    /// Inserts a blob withdrawn long ago; the caller deletes it again, so the local DB is left as found.
    async fn insert_withdrawn_blob(pool: &PgPool, sha: &str) {
        sqlx::query(
            "INSERT INTO blobs (sha256, size_bytes, mime_type, uploader_user_id, withdrawn_at)
             SELECT $1, 1, 'text/plain', (SELECT MIN(id) FROM users), now() - interval '1 year'",
        )
        .bind(sha)
        .execute(pool)
        .await
        .unwrap();
    }

    async fn row_exists(pool: &PgPool, sha: &str) -> bool {
        sqlx::query_scalar::<_, bool>("SELECT EXISTS (SELECT 1 FROM blobs WHERE sha256 = $1)")
            .bind(sha)
            .fetch_one(pool)
            .await
            .unwrap()
    }

    /// Needs a local Postgres: `DATABASE_URL=... cargo test --bins -- --ignored erase_`
    #[tokio::test]
    #[ignore]
    async fn erase_skips_a_blob_restored_since_it_was_selected() {
        let pool = local_pool().await;
        let sha = format!("test-erase-skip-{}", std::process::id());
        insert_withdrawn_blob(&pool, &sha).await;
        restore_withdrawn(&pool, &sha).await.unwrap();

        let deleted = Arc::new(AtomicBool::new(false));
        let flag = deleted.clone();
        let outcome = erase_one(&pool, &sha, 60, || async move {
            flag.store(true, Ordering::SeqCst);
            Ok(())
        })
        .await
        .unwrap();

        let still_there = row_exists(&pool, &sha).await;
        sqlx::query("DELETE FROM blobs WHERE sha256 = $1")
            .bind(&sha)
            .execute(&pool)
            .await
            .unwrap();
        assert!(matches!(outcome, EraseOutcome::Skipped));
        assert!(
            !deleted.load(Ordering::SeqCst),
            "storage object must survive a restore"
        );
        assert!(still_there);
    }

    /// The race itself: a restore that lands while the object is being deleted must lose.
    #[tokio::test]
    #[ignore]
    async fn erase_blocks_a_concurrent_restore_until_the_row_is_gone() {
        let pool = local_pool().await;
        let sha = format!("test-erase-race-{}", std::process::id());
        insert_withdrawn_blob(&pool, &sha).await;

        let (storage_reached, reached_rx) = tokio::sync::oneshot::channel::<()>();
        let (release, release_rx) = tokio::sync::oneshot::channel::<()>();
        let erase_pool = pool.clone();
        let erase_sha = sha.clone();
        let erase = tokio::spawn(async move {
            erase_one(&erase_pool, &erase_sha, 60, || async move {
                let _ = storage_reached.send(());
                let _ = release_rx.await;
                Ok(())
            })
            .await
        });
        reached_rx.await.unwrap();

        let restore_pool = pool.clone();
        let restore_sha = sha.clone();
        let restore =
            tokio::spawn(async move { restore_withdrawn(&restore_pool, &restore_sha).await });
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        assert!(
            !restore.is_finished(),
            "restore must wait for the erase's row lock"
        );

        release.send(()).unwrap();
        let outcome = erase.await.unwrap().unwrap();
        let restored = restore.await.unwrap().unwrap();
        let leftover = row_exists(&pool, &sha).await;
        sqlx::query("DELETE FROM blobs WHERE sha256 = $1")
            .bind(&sha)
            .execute(&pool)
            .await
            .unwrap();
        assert!(matches!(outcome, EraseOutcome::Erased));
        assert!(!restored, "restore must report the file gone, not restored");
        assert!(!leftover);
    }

    /// The defect this module was left with after `e727265` fixed its sibling: `-100` parses
    /// as a perfectly good i64, and in SQL `withdrawn_at < now() - ('-100 seconds')::interval`
    /// is `withdrawn_at < now() + 100s` — every withdrawn row, erased irreversibly on the
    /// first sweep, from one mistyped environment variable.
    #[test]
    fn a_negative_duration_cannot_reach_the_sweep() {
        let cfg = LifecycleConfig::resolve(None, Some("-100"), Some("-100"), None);
        assert_eq!(cfg.withdrawal_after_secs, DEFAULT_WITHDRAWAL_AFTER_SECS);
        assert_eq!(cfg.erasure_after_secs, DEFAULT_ERASURE_AFTER_SECS);
    }

    #[test]
    fn a_zero_duration_cannot_reach_the_sweep() {
        // `< now()` matches everything already created, which is the same loss by a different
        // arithmetic route.
        let cfg = LifecycleConfig::resolve(None, Some("0"), Some("0"), None);
        assert_eq!(cfg.withdrawal_after_secs, DEFAULT_WITHDRAWAL_AFTER_SECS);
        assert_eq!(cfg.erasure_after_secs, DEFAULT_ERASURE_AFTER_SECS);
    }

    #[test]
    fn the_poll_never_becomes_a_busy_loop() {
        assert!(LifecycleConfig::resolve(Some("0"), None, None, None).poll_ms >= 1_000);
    }

    #[test]
    fn erasure_is_deferred_below_the_buckets_retention_window() {
        // Erasing earlier than the bucket allows deletes nothing sooner — the delete is
        // refused with RetentionPolicyNotMet — it only fails every sweep until the policy
        // expires. A short-but-positive pair is pushed out rather than left to churn.
        let cfg = LifecycleConfig::resolve(None, Some("86400"), Some("86400"), None);
        assert!(
            cfg.withdrawal_after_secs + cfg.erasure_after_secs >= DEFAULT_MIN_TOTAL_LIFETIME_SECS
        );
        assert_eq!(
            cfg.withdrawal_after_secs, 86_400,
            "withdrawal is untouched; only erasure moves"
        );
    }

    #[test]
    fn the_defaults_already_clear_the_retention_window() {
        let cfg = LifecycleConfig::resolve(None, None, None, None);
        assert!(
            cfg.withdrawal_after_secs + cfg.erasure_after_secs >= DEFAULT_MIN_TOTAL_LIFETIME_SECS
        );
    }

    #[test]
    fn resolve_defaults_when_all_env_absent() {
        let cfg = LifecycleConfig::resolve(None, None, None, None);
        assert_eq!(cfg.poll_ms, DEFAULT_POLL_MS);
        assert_eq!(cfg.withdrawal_after_secs, DEFAULT_WITHDRAWAL_AFTER_SECS);
        assert_eq!(cfg.erasure_after_secs, DEFAULT_ERASURE_AFTER_SECS);
    }

    #[test]
    fn resolve_falls_back_on_empty_string() {
        // This is what `docker-compose.yaml`'s `${VAR:-}` produces when the var is unset --
        // an empty string, not a missing key. `"".parse()` fails for both i64 and u64, so the
        // fallback must trigger exactly like the `None` case above.
        let cfg = LifecycleConfig::resolve(Some(""), Some(""), Some(""), None);
        assert_eq!(cfg.poll_ms, DEFAULT_POLL_MS);
        assert_eq!(cfg.withdrawal_after_secs, DEFAULT_WITHDRAWAL_AFTER_SECS);
        assert_eq!(cfg.erasure_after_secs, DEFAULT_ERASURE_AFTER_SECS);
    }

    #[test]
    fn resolve_falls_back_on_garbage() {
        let cfg = LifecycleConfig::resolve(Some("abc"), Some("not-a-number"), Some("-"), None);
        assert_eq!(cfg.poll_ms, DEFAULT_POLL_MS);
        assert_eq!(cfg.withdrawal_after_secs, DEFAULT_WITHDRAWAL_AFTER_SECS);
        assert_eq!(cfg.erasure_after_secs, DEFAULT_ERASURE_AFTER_SECS);
    }

    #[test]
    fn resolve_parses_valid_values() {
        // Floor disabled, as a local withdraw -> restore -> erase cycle test would: the
        // durations exist to be shortened to seconds, and a bucket without a retention policy
        // has nothing to clear.
        let cfg = LifecycleConfig::resolve(Some("2000"), Some("20"), Some("40"), Some("0"));
        assert_eq!(cfg.poll_ms, 2000);
        assert_eq!(cfg.withdrawal_after_secs, 20);
        assert_eq!(cfg.erasure_after_secs, 40);
    }

    #[test]
    fn projected_dates_for_a_live_blob() {
        let cfg = LifecycleConfig::resolve(None, Some("604800"), Some("15724800"), None);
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
        let cfg = LifecycleConfig::resolve(None, Some("604800"), Some("15724800"), None);
        let last_accessed = Utc::now() - Duration::days(10);
        let withdrawn_at = Utc::now() - Duration::days(2);
        let (withdraws_at, erases_at) = cfg.projected_dates(Some(withdrawn_at), last_accessed);
        assert_eq!(withdraws_at, None);
        assert_eq!(erases_at, Some(withdrawn_at + Duration::seconds(15724800)));
    }
}
