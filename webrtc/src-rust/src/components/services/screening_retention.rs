//! Minimises decided pro bono applications.
//!
//! `screening_submissions.form_data` holds the Annex B declaration: full name, combined monthly
//! family income, sources of income, position in employment, family details, the ground applied
//! for and a signature — tied to a named lawyer and a date. It is the most sensitive thing the
//! platform stores about a client, and the people it describes are by definition in financial
//! hardship.
//!
//! The platform needs it to route the application and for the lawyer to decide it. It does not
//! need it afterwards: the reviewing lawyer can download both the submitted form and the Annex
//! B-1 certification from their queue, so the record continues to exist with the professional
//! who is obliged to keep it. This sweep ends the platform's custody, not the record.
//!
//! **Two stages.** The decision (approve or reject) soft-deletes the form by stamping
//! `form_soft_deleted_at` (`api/screening.rs`); the form stays in place and restorable, by
//! clearing that column, while the lawyer downloads it. This sweep hard-deletes it once the
//! window has passed. The clock is that stamp, not `updated_at`, which any later write to the
//! row would reset.
//!
//! What survives: who applied, to whom, the outcome, when, the reviewer's notes, the pro bono
//! code and the file keys. Enough to answer "was this granted, by whom, when" without holding
//! the household finances that justified it.
//!
//! **Database backups are not swept.** The pre-deploy `pg_dump`s keep a cleared form until they
//! rotate out, so erasure is complete only after that.
//!
//! **The uploaded files are not covered here.** The certificate and the signed declaration stay
//! in the document bucket, which enforces its own retention window, so erasing them needs a
//! bucket-aware second stage. Their keys are columns and survive this sweep.
//!
//! Degrades cleanly on the frontend: `queueRows.ts` computes `hasForm` from `form_data` being
//! present, and a false `hasForm` hides both the "Form" viewer and the downloads, so a
//! minimised row renders as a decided application without an attached declaration.

use sqlx::PgPool;
use std::time::Duration;
use tracing::{error, info};

use crate::components::services::audit_log::{log_event, LogEventParams};

/// Seven days after the decision: long enough for the lawyer to download the form and for a
/// mistaken decision to be caught, short enough that the platform does not keep a household's
/// income on file. `GET /screening/submissions/retention` serves this (and whether the sweep
/// is enabled at all) so the frontend countdown reads it instead of guessing.
const DEFAULT_FORM_RETENTION_SECS: i64 = 7 * 24 * 3600;

/// Hourly. The window is measured in months, so there is nothing to gain from sweeping often,
/// and a quiet worker is easier to read past in the logs.
const DEFAULT_POLL_MS: u64 = 60 * 60 * 1000;

/// Bounded so one pass cannot hold a long transaction over a large backlog on first run.
const BATCH: i64 = 500;

fn env_i64(key: &str, default: i64) -> i64 {
    std::env::var(key)
        .ok()
        .and_then(|v| v.parse::<i64>().ok())
        .filter(|v| *v > 0)
        .unwrap_or(default)
}

/// Opt-in: the sweep irreversibly clears data, and this binary is also what developers run
/// against shared databases.
fn enabled() -> bool {
    matches!(
        std::env::var("SCREENING_RETENTION_ENABLED").as_deref(),
        Ok("true" | "1")
    )
}

/// Whether the sweep is actually running here, read fresh so the policy endpoint agrees with
/// `start_screening_retention_worker`'s own check at startup.
pub fn retention_enabled() -> bool {
    enabled()
}

/// The window in effect on this deployment, in seconds. Read at call time, same as the worker.
pub fn retention_secs() -> i64 {
    env_i64("SCREENING_FORM_RETENTION_SECS", DEFAULT_FORM_RETENTION_SECS)
}

/// Spawns the sweep. Never fatal: a deployment that cannot minimise should still serve, and say
/// why in the log.
pub fn start_screening_retention_worker(pool: PgPool) {
    if !enabled() {
        info!("[screening_retention] disabled; set SCREENING_RETENTION_ENABLED=true to run");
        return;
    }
    let retention_secs = env_i64("SCREENING_FORM_RETENTION_SECS", DEFAULT_FORM_RETENTION_SECS);
    let poll_ms = env_i64("SCREENING_RETENTION_POLL_MS", DEFAULT_POLL_MS as i64) as u64;

    info!(
        retention_secs,
        poll_ms, "[screening_retention] worker started"
    );

    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_millis(poll_ms));
        loop {
            ticker.tick().await;
            minimise_decided(&pool, retention_secs).await;
        }
    });
}

/// Clears `form_data` on submissions soft-deleted longer ago than the retention window.
///
/// `form_data IS NOT NULL` in the predicate is what makes this idempotent — an already-minimised
/// row is not matched again, so the sweep does not re-log the same submission every hour.
async fn minimise_decided(pool: &PgPool, retention_secs: i64) {
    let rows = sqlx::query_as::<_, (i64, i32, i32)>(
        "UPDATE screening_submissions
            SET form_data = NULL
          WHERE id IN (
              SELECT id
                FROM screening_submissions
               WHERE form_data IS NOT NULL
                 AND form_soft_deleted_at < now() - ($1 || ' seconds')::interval
               ORDER BY form_soft_deleted_at
               LIMIT $2
          )
      RETURNING id, client_id, lawyer_id",
    )
    .bind(retention_secs.to_string())
    .bind(BATCH)
    .fetch_all(pool)
    .await;

    let rows = match rows {
        Ok(rows) => rows,
        Err(e) => {
            error!(error = ?e, "[screening_retention] sweep failed");
            return;
        }
    };

    if rows.is_empty() {
        return;
    }

    info!(
        count = rows.len(),
        "[screening_retention] cleared the declaration from decided applications"
    );

    for (id, client_id, lawyer_id) in rows {
        let message = format!(
            "Cleared the Annex B declaration from decided application #{id} \
             (client {client_id}, lawyer {lawyer_id}) after the retention window"
        );
        // Category `other`: `audit_logs.category` is a DB CHECK whose migrations each drop and
        // re-add the constraint with a full literal list, so whichever runs last silently
        // discards values it does not know about. That has cost three categories already.
        // Adding one for a single worker is not worth re-opening it, and the event type below
        // carries the meaning anyway.
        log_event(
            pool,
            LogEventParams {
                category: "other",
                event_type: "screening.form_minimised",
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
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sweep_is_off_unless_explicitly_enabled() {
        std::env::remove_var("SCREENING_RETENTION_ENABLED");
        assert!(!enabled());
        for (v, want) in [
            ("true", true),
            ("1", true),
            ("false", false),
            ("yes", false),
            ("", false),
        ] {
            std::env::set_var("SCREENING_RETENTION_ENABLED", v);
            assert_eq!(enabled(), want, "{v:?}");
        }
        std::env::remove_var("SCREENING_RETENTION_ENABLED");
    }

    #[test]
    fn retention_defaults_to_seven_days() {
        assert_eq!(DEFAULT_FORM_RETENTION_SECS, 604_800);
    }

    #[test]
    fn env_overrides_are_accepted_but_nonsense_is_not() {
        // Tunable so a full submit -> decide -> minimise cycle can be exercised in one sitting
        // during testing. Zero and negative would mean "clear everything immediately", which is
        // a config typo rather than a request, so they fall back to the default.
        std::env::set_var("SCREENING_TEST_RETENTION", "60");
        assert_eq!(env_i64("SCREENING_TEST_RETENTION", 999), 60);

        for bad in ["0", "-1", "soon", ""] {
            std::env::set_var("SCREENING_TEST_RETENTION", bad);
            assert_eq!(
                env_i64("SCREENING_TEST_RETENTION", 999),
                999,
                "{bad:?} should fall back"
            );
        }
        std::env::remove_var("SCREENING_TEST_RETENTION");
    }
}
