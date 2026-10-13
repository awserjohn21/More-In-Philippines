//! Destroys lawyer verification evidence once a decision has been made, in two stages.
//!
//! The affidavit, identification card and verification photograph exist to answer one question —
//! may this person practise here — and the reviewer answers it once. The decision survives
//! (`status`, `reviewer_notes`, `reviewed_at`); the documents behind it do not.
//!
//! **Stage A (unlink)** runs once a decision is older than the grace window: in one transaction
//! it queues each bucket object in `evidence_deletion_queue` and clears the row's keys. From
//! then on nothing in the app can reach the files, because the document endpoint only serves
//! keys some table tracks.
//!
//! **Stage B (destroy)** deletes queued objects once the bucket allows it. The identity bucket
//! holds a locked retention policy and refuses an earlier delete (`RetentionPolicyNotMet`), so
//! each entry carries a `delete_after` of the row's creation plus that window. Queueing first
//! also fixes the old order, which deleted objects and then cleared keys: a failure between the
//! two left the database pointing at files that were gone.
//!
//! Workers rather than an inline delete: storage can be slow, down, or refuse while a retention
//! window is open, and none of that should fail a lawyer's approval.

use chrono::{DateTime, Utc};
use sqlx::PgPool;
use std::time::Duration;
use tracing::{error, info, warn};

use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::identity_store;

/// Grace after the decision, so a disputed or mistaken one can still be looked at. This is how
/// long reviewers can keep viewing the evidence.
const DEFAULT_GRACE_SECS: i64 = 7 * 24 * 3600;
/// The identity bucket holds a locked ~6-month retention policy. Same 187-day floor as
/// `attachment_lifecycle`; raise both together if the bucket's policy is raised.
const DEFAULT_BUCKET_RETENTION_SECS: i64 = 187 * 24 * 3600;
const DEFAULT_POLL_MS: u64 = 60 * 60 * 1000;
const BATCH: i64 = 100;
/// Keys are read through `substr(.., 1, KEY_PREFIX)`; one this long may have been cut short.
const KEY_PREFIX: usize = 1024;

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
/// Key shredding always runs: it only clears a DB column, and without it an approved submission
/// would stay readable for good. Unlinking and deleting objects stay opt-in.
pub fn start_affidavit_evidence_retention_worker(pool: PgPool) {
    let delete_objects = enabled();
    let grace_secs = env_i64("AFFIDAVIT_EVIDENCE_GRACE_SECS", DEFAULT_GRACE_SECS);
    let bucket_retention_secs = env_i64(
        "AFFIDAVIT_EVIDENCE_BUCKET_RETENTION_SECS",
        DEFAULT_BUCKET_RETENTION_SECS,
    );
    let poll_ms = env_i64("AFFIDAVIT_EVIDENCE_POLL_MS", DEFAULT_POLL_MS as i64) as u64;

    if delete_objects {
        info!(
            grace_secs,
            bucket_retention_secs, poll_ms, "[affidavit_evidence] worker started"
        );
    } else {
        info!(
            grace_secs,
            poll_ms,
            "[affidavit_evidence] shredding keys only; set AFFIDAVIT_EVIDENCE_RETENTION_ENABLED=true to also delete objects"
        );
    }

    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_millis(poll_ms));
        loop {
            ticker.tick().await;
            shred_decided_keys(&pool, grace_secs).await;
            if delete_objects {
                unlink_decided(&pool, grace_secs, bucket_retention_secs).await;
                destroy_due(&pool).await;
            }
        }
    });
}

/// Destroys the wrapped key of every submission decided more than the grace ago, and the
/// watermarked copy's key with it (its hash stays). The objects stay linked (stage A handles them
/// when enabled) but can no longer be decrypted.
async fn shred_decided_keys(pool: &PgPool, grace_secs: i64) {
    shred_watermark_keys(pool, grace_secs).await;
    let result = sqlx::query(
        "UPDATE affidavit_screening_submissions
            SET key_destroyed_at = now(), wrapped_file_key = NULL
          WHERE status <> 'pending'
            AND wrapped_file_key IS NOT NULL
            AND updated_at < now() - ($1 || ' seconds')::interval",
    )
    .bind(grace_secs.to_string())
    .execute(pool)
    .await;
    match result {
        Ok(r) if r.rows_affected() > 0 => {
            info!(
                shredded = r.rows_affected(),
                "[affidavit_evidence] evidence keys destroyed"
            )
        }
        Ok(_) => {}
        Err(e) => {
            error!(error = ?e, "[affidavit_evidence] key shredding failed; next pass retries")
        }
    }
}

async fn shred_watermark_keys(pool: &PgPool, grace_secs: i64) {
    let result = sqlx::query(
        "UPDATE affidavit_screening_submissions
            SET watermark_file_key = NULL
          WHERE status <> 'pending'
            AND watermark_file_key IS NOT NULL
            AND updated_at < now() - ($1 || ' seconds')::interval",
    )
    .bind(grace_secs.to_string())
    .execute(pool)
    .await;
    match result {
        Ok(r) if r.rows_affected() > 0 => {
            info!(
                shredded = r.rows_affected(),
                "[affidavit_evidence] watermark keys destroyed"
            )
        }
        Ok(_) => {}
        Err(e) => {
            error!(error = ?e, "[affidavit_evidence] watermark key shredding failed; next pass retries")
        }
    }
}

type Candidate = (
    i64,
    Option<i32>,
    Option<String>,
    Option<String>,
    Option<String>,
    DateTime<Utc>,
);

/// Stage A.
async fn unlink_decided(pool: &PgPool, grace_secs: i64, bucket_retention_secs: i64) {
    // The COALESCE is what makes this idempotent -- an already-cleared row stops matching.
    let rows = sqlx::query_as::<_, Candidate>(
        // `substr(..., 1024)` rather than the column: a key is at most a few dozen characters,
        // but an inline `data:` image in the same column runs to megabytes, and selecting three
        // of those across a batch moved ~40 MB per pass (2s, and a slow-statement warning).
        // A truncated `data:` prefix still classifies as Inline, which needs no value at all.
        "SELECT id, lawyer_id,
                substr(affidavit_key, 1, 1024),
                substr(id_card_key, 1, 1024),
                substr(selfie_key, 1, 1024),
                created_at + ($3 || ' seconds')::interval
           FROM affidavit_screening_submissions
          WHERE status <> 'pending'
            AND updated_at < now() - ($1 || ' seconds')::interval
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
            error!(error = ?e, "[affidavit_evidence] unlink query failed");
            return;
        }
    };

    for (id, lawyer_id, affidavit, id_card, selfie, delete_after) in rows {
        unlink_one(
            pool,
            id,
            lawyer_id,
            [affidavit, id_card, selfie],
            delete_after,
            bucket_retention_secs,
        )
        .await;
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

/// The bucket objects among `keys`. An inline image needs no deletion (clearing the column is
/// the erasure), a remote one is not ours to delete, and a key as long as the read prefix may
/// have been truncated, so queueing it could delete the wrong object.
fn queueable(keys: &[Option<String>; 3]) -> Vec<String> {
    keys.iter()
        .flatten()
        .filter_map(|k| match classify(k) {
            Key::Object(k) if k.len() < KEY_PREFIX => Some(k.to_string()),
            Key::Object(_) => {
                warn!("[affidavit_evidence] key too long to trust; not queued for deletion");
                None
            }
            Key::Remote(url) => {
                // Logged rather than silently skipped: the row will read as erased while the
                // bytes remain on whatever host holds them.
                warn!(url = %url,
                      "[affidavit_evidence] evidence is hosted elsewhere; clearing the reference \
                       but the remote copy is not deleted");
                None
            }
            Key::Inline => None,
        })
        .collect()
}

async fn unlink_one(
    pool: &PgPool,
    id: i64,
    lawyer_id: Option<i32>,
    keys: [Option<String>; 3],
    delete_after: DateTime<Utc>,
    bucket_retention_secs: i64,
) {
    let mut objects = queueable(&keys);

    // Queue and clear together: either both happen or neither, so a failure can never leave
    // objects with no record of them, or keys pointing at nothing.
    let result: Result<(), sqlx::Error> = async {
        let mut tx = pool.begin().await?;
        // The watermarked copy was written at approval, not at submission, so its bucket
        // retention runs from the decision.
        let stamped: Option<(Option<String>, Option<String>, DateTime<Utc>)> = sqlx::query_as(
            "SELECT watermark_affidavit_key, watermark_id_card_key,
                    updated_at + ($2 || ' seconds')::interval
               FROM affidavit_screening_submissions WHERE id = $1 FOR UPDATE",
        )
        .bind(id)
        .bind(bucket_retention_secs.to_string())
        .fetch_optional(&mut *tx)
        .await?;
        let mut queue: Vec<(String, DateTime<Utc>)> =
            objects.iter().map(|k| (k.clone(), delete_after)).collect();
        if let Some((a, i, stamped_after)) = stamped {
            for key in [a, i].into_iter().flatten() {
                objects.push(key.clone());
                queue.push((key, stamped_after));
            }
        }
        for (key, after) in &queue {
            sqlx::query(
                "INSERT INTO evidence_deletion_queue (bucket, object_key, source, delete_after)
                 VALUES ('identity', $1, $2, GREATEST(now(), $3))
                 ON CONFLICT (bucket, object_key) DO NOTHING",
            )
            .bind(key)
            .bind(format!("affidavit_submission:{id}"))
            .bind(after)
            .execute(&mut *tx)
            .await?;
        }
        // Destroying the wrapped key (crypto-shredding) makes the queued ciphertext unreadable
        // now, months before the bucket's locked retention allows the delete.
        sqlx::query(
            "UPDATE affidavit_screening_submissions
                SET affidavit_key = NULL, id_card_key = NULL, selfie_key = NULL,
                    key_destroyed_at = COALESCE(key_destroyed_at,
                        CASE WHEN wrapped_file_key IS NOT NULL THEN now() END),
                    wrapped_file_key = NULL,
                    watermark_affidavit_key = NULL, watermark_id_card_key = NULL,
                    watermark_file_key = NULL
              WHERE id = $1",
        )
        .bind(id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await
    }
    .await;

    if let Err(e) = result {
        error!(submission_id = id, error = ?e, "[affidavit_evidence] unlink failed; next pass retries");
        return;
    }

    info!(
        submission_id = id,
        queued = objects.len(),
        "[affidavit_evidence] verification evidence unlinked"
    );

    let who = lawyer_id.map_or_else(|| "no linked lawyer".to_string(), |l| format!("lawyer {l}"));
    let message = format!(
        "Unlinked {} verification object(s) for decided affidavit submission #{id} ({who}); deletion queued",
        objects.len()
    );
    log_event(
        pool,
        LogEventParams {
            category: "other",
            event_type: "affidavit.evidence_unlinked",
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

/// Stage B.
async fn destroy_due(pool: &PgPool) {
    let due = sqlx::query_as::<_, (i64, String)>(
        "SELECT id, object_key
           FROM evidence_deletion_queue
          WHERE bucket = 'identity' AND deleted_at IS NULL AND delete_after <= now()
          ORDER BY delete_after
          LIMIT $1",
    )
    .bind(BATCH)
    .fetch_all(pool)
    .await;

    let due = match due {
        Ok(due) => due,
        Err(e) => {
            error!(error = ?e, "[affidavit_evidence] deletion queue query failed");
            return;
        }
    };

    for (queue_id, key) in due {
        // `continue`, not `return`: one object the bucket refuses must not hold up the rest.
        if let Err(e) = identity_store::delete(&key).await {
            warn!(queue_id, key = %key, error = %e,
                  "[affidavit_evidence] delete failed, retrying next pass");
            continue;
        }
        if let Err(e) =
            sqlx::query("UPDATE evidence_deletion_queue SET deleted_at = now() WHERE id = $1")
                .bind(queue_id)
                .execute(pool)
                .await
        {
            // `identity_store::delete` treats a missing object as success, so the next pass
            // converges rather than wedging.
            error!(queue_id, error = ?e, "[affidavit_evidence] deleted but not marked; next pass will finish");
            continue;
        }
        log_event(
            pool,
            LogEventParams {
                category: "other",
                event_type: "affidavit.evidence_destroyed",
                severity: "info",
                actor_user_id: None,
                actor_npub: None,
                actor_role: None,
                message: &format!("Destroyed queued verification object (queue entry #{queue_id})"),
                details: None,
            },
        )
        .await;
    }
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
    fn only_bucket_objects_are_queued_for_deletion() {
        let long = "k".repeat(KEY_PREFIX);
        let keys = [
            Some("identity/12/a.jpg".to_string()),
            Some("data:image/jpeg;base64,AAAA".to_string()),
            Some("https://blossom.example/abc".to_string()),
        ];
        assert_eq!(queueable(&keys), vec!["identity/12/a.jpg".to_string()]);
        assert!(queueable(&[Some(long), None, None]).is_empty());
        assert!(queueable(&[None, None, None]).is_empty());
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
