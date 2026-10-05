//! Destroys lawyer verification evidence once a decision has been made.
//!
//! The affidavit, identification card and verification photograph exist to answer one question —
//! may this person practise here — and the reviewer answers it once. The decision survives
//! (`status`, `reviewer_notes`, `reviewed_at`); the documents behind it do not.
//!
//! A worker rather than an inline delete: storage can be slow, down, or refuse while a bucket
//! retention window is open, and none of that should fail a lawyer's approval.

use sqlx::PgPool;
use std::time::Duration;
use tracing::{error, info, warn};

use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::identity_store;

/// Grace after the decision, so a disputed or mistaken one can still be looked at.
const DEFAULT_GRACE_SECS: i64 = 7 * 24 * 3600;
/// The identity bucket holds a locked ~6-month retention policy: a delete before it expires is
/// refused (`RetentionPolicyNotMet`), and a sweep that kept trying would warn on every row each
/// hour and never get past its first `BATCH`. So a row is only eligible once it is this old,
/// measured from creation as a stand-in for the upload. Same 187-day floor as
/// `attachment_lifecycle`; raise both together if the bucket's policy is raised.
const DEFAULT_BUCKET_RETENTION_SECS: i64 = 187 * 24 * 3600;
const DEFAULT_POLL_MS: u64 = 60 * 60 * 1000;
const BATCH: i64 = 100;

fn env_i64(key: &str, default: i64) -> i64 {
    std::env::var(key)
        .ok()
        .and_then(|v| v.parse::<i64>().ok())
        .filter(|v| *v > 0)
        .unwrap_or(default)
}

/// Opt-in: this deletes objects from the identity bucket irreversibly, and the same binary is
/// run for development against shared databases and storage.
fn enabled() -> bool {
    matches!(
        std::env::var("AFFIDAVIT_EVIDENCE_RETENTION_ENABLED").as_deref(),
        Ok("true" | "1")
    )
}

/// Never fatal: a deployment that cannot destroy evidence should still serve, and say so.
pub fn start_affidavit_evidence_retention_worker(pool: PgPool) {
    if !enabled() {
        info!(
            "[affidavit_evidence] disabled; set AFFIDAVIT_EVIDENCE_RETENTION_ENABLED=true to run"
        );
        return;
    }
    let grace_secs = env_i64("AFFIDAVIT_EVIDENCE_GRACE_SECS", DEFAULT_GRACE_SECS);
    let bucket_retention_secs = env_i64(
        "AFFIDAVIT_EVIDENCE_BUCKET_RETENTION_SECS",
        DEFAULT_BUCKET_RETENTION_SECS,
    );
    let poll_ms = env_i64("AFFIDAVIT_EVIDENCE_POLL_MS", DEFAULT_POLL_MS as i64) as u64;

    info!(
        grace_secs,
        bucket_retention_secs, poll_ms, "[affidavit_evidence] worker started"
    );

    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_millis(poll_ms));
        loop {
            ticker.tick().await;
            erase_decided(&pool, grace_secs, bucket_retention_secs).await;
        }
    });
}

async fn erase_decided(pool: &PgPool, grace_secs: i64, bucket_retention_secs: i64) {
    // The COALESCE is what makes this idempotent -- an already-cleared row stops matching.
    let rows = sqlx::query_as::<_, (i64, i32, Option<String>, Option<String>, Option<String>)>(
        // `substr(..., 1024)` rather than the column: a key is at most a few dozen characters,
        // but an inline `data:` image in the same column runs to megabytes, and selecting three
        // of those across a batch moved ~40 MB per pass (2s, and a slow-statement warning).
        // A truncated `data:` prefix still classifies as Inline, which needs no value at all.
        "SELECT id, lawyer_id,
                substr(affidavit_key, 1, 1024),
                substr(id_card_key, 1, 1024),
                substr(selfie_key, 1, 1024)
           FROM affidavit_screening_submissions
          WHERE status <> 'pending'
            AND updated_at < now() - ($1 || ' seconds')::interval
            AND created_at < now() - ($3 || ' seconds')::interval
            AND COALESCE(affidavit_key, id_card_key, selfie_key) IS NOT NULL
          ORDER BY updated_at
          LIMIT $2",
    )
    .bind(grace_secs.to_string())
    .bind(BATCH)
    .bind(bucket_retention_secs.to_string())
    .fetch_all(pool)
    .await;

    let rows = match rows {
        Ok(rows) => rows,
        Err(e) => {
            error!(error = ?e, "[affidavit_evidence] sweep query failed");
            return;
        }
    };

    for (id, lawyer_id, affidavit, id_card, selfie) in rows {
        erase_one(pool, id, lawyer_id, [affidavit, id_card, selfie]).await;
    }
}

/// These columns are polymorphic. Most hold an object key, but `data:` URLs carrying the image
/// inline are also legal here (the same pattern as `profile_pic_url`), and some rows hold a full
/// Blossom URL. Handing a 2 MB `data:` URL to S3 is not a failed delete -- the SDK panics
/// building the request URI -- so the kind has to be decided before any storage call.
enum Key<'a> {
    /// An object in our own bucket: delete it.
    Object(&'a str),
    /// The image itself, in the column. Clearing the column *is* the erasure.
    Inline,
    /// Hosted elsewhere. We can clear our pointer but cannot delete their copy.
    Remote(&'a str),
}

fn classify(key: &str) -> Key<'_> {
    if key.starts_with("data:") {
        Key::Inline
    } else if key.starts_with("http://") || key.starts_with("https://") {
        Key::Remote(key)
    } else {
        Key::Object(key)
    }
}

async fn erase_one(pool: &PgPool, id: i64, lawyer_id: i32, keys: [Option<String>; 3]) {
    let keys: Vec<String> = keys.into_iter().flatten().collect();

    // Objects before keys: clearing the keys first would strand bytes nothing points at and
    // nothing will retry.
    for key in &keys {
        match classify(key) {
            Key::Object(k) => {
                if let Err(e) = identity_store::delete(k).await {
                    warn!(submission_id = id, key = %k, error = %e,
                          "[affidavit_evidence] delete failed, retrying next pass");
                    return;
                }
            }
            Key::Inline => {}
            Key::Remote(url) => {
                // Logged rather than silently skipped: the row will read as erased while the
                // bytes remain on whatever host holds them.
                warn!(submission_id = id, url = %url,
                      "[affidavit_evidence] evidence is hosted elsewhere; clearing the reference \
                       but the remote copy is not deleted");
            }
        }
    }

    if let Err(e) = sqlx::query(
        "UPDATE affidavit_screening_submissions
            SET affidavit_key = NULL, id_card_key = NULL, selfie_key = NULL
          WHERE id = $1",
    )
    .bind(id)
    .execute(pool)
    .await
    {
        // Objects are gone, keys remain. `identity_store::delete` treats a missing object as
        // success, so the next pass converges rather than wedging.
        error!(submission_id = id, error = ?e,
               "[affidavit_evidence] objects deleted but keys not cleared; next pass will finish");
        return;
    }

    info!(
        submission_id = id,
        count = keys.len(),
        "[affidavit_evidence] verification evidence destroyed"
    );

    let message = format!(
        "Destroyed {} verification document(s) for decided affidavit submission #{id} (lawyer {lawyer_id})",
        keys.len()
    );
    log_event(
        pool,
        LogEventParams {
            category: "other",
            event_type: "affidavit.evidence_destroyed",
            severity: "info",
            actor_user_id: None,
            actor_npub: None,
            actor_role: None,
            message: &message,
            details: None,
        },
    )
    .await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sweep_is_off_unless_explicitly_enabled() {
        std::env::remove_var("AFFIDAVIT_EVIDENCE_RETENTION_ENABLED");
        assert!(!enabled());
        for (v, want) in [
            ("true", true),
            ("1", true),
            ("false", false),
            ("yes", false),
            ("", false),
        ] {
            std::env::set_var("AFFIDAVIT_EVIDENCE_RETENTION_ENABLED", v);
            assert_eq!(enabled(), want, "{v:?}");
        }
        std::env::remove_var("AFFIDAVIT_EVIDENCE_RETENTION_ENABLED");
    }

    #[test]
    fn the_default_floor_clears_a_six_month_bucket_policy() {
        // 6 months is at most 186 days; the floor must sit above it or deletes are refused.
        assert!(DEFAULT_BUCKET_RETENTION_SECS > 186 * 24 * 3600);
    }

    #[test]
    fn grace_defaults_to_seven_days() {
        assert_eq!(DEFAULT_GRACE_SECS, 604_800);
    }

    #[test]
    fn a_nonsense_grace_falls_back_rather_than_wiping_immediately() {
        // Zero or negative would destroy every decided submission's evidence at once, and it
        // cannot be recovered.
        std::env::set_var("AFFIDAVIT_EVIDENCE_TEST", "120");
        assert_eq!(env_i64("AFFIDAVIT_EVIDENCE_TEST", 999), 120);

        for bad in ["0", "-1", "", "soon"] {
            std::env::set_var("AFFIDAVIT_EVIDENCE_TEST", bad);
            assert_eq!(env_i64("AFFIDAVIT_EVIDENCE_TEST", 999), 999, "{bad:?}");
        }
        std::env::remove_var("AFFIDAVIT_EVIDENCE_TEST");
    }
}
