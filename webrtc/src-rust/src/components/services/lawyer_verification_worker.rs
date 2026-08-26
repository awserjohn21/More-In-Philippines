use serde_json::json;
use sqlx::{PgPool, Row};
use std::time::Duration;
use tokio::time::sleep;
use tracing::{error, info, warn};

use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::lawyer_scraper::verify_generic_lawyer;

struct QueuedVerificationRow {
    id: i64,
    lawyer_id: Option<i32>,
    full_name: String,
    country: String,
    lawyer_registry_website: Option<String>,
}

const DEFAULT_POLL_INTERVAL: Duration = Duration::from_secs(5);
const MAX_BACKOFF: Duration = Duration::from_secs(60);

/// Returns the configured poll interval from `LAWYER_VERIFICATION_POLL_SECS` env var or default 5s.
fn get_poll_interval() -> Duration {
    std::env::var("LAWYER_VERIFICATION_POLL_SECS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .map(Duration::from_secs)
        .unwrap_or(DEFAULT_POLL_INTERVAL)
}

/// Starts the background worker for generic lawyer verification.
pub fn start_lawyer_verification_worker(pool: PgPool) {
    tokio::spawn(async move {
        info!("Starting generic lawyer verification worker loop");
        let poll_interval = get_poll_interval();
        let mut backoff = poll_interval;
        loop {
            match process_queued_verifications(&pool).await {
                Ok(()) => {
                    backoff = poll_interval;
                    sleep(poll_interval).await;
                }
                Err(e) => {
                    error!(error = ?e, "Error processing queued generic lawyer verifications");
                    sleep(backoff).await;
                    backoff = std::cmp::min(backoff * 2, MAX_BACKOFF);
                }
            }
        }
    });
}

async fn recover_stale_running_verifications(pool: &PgPool) -> Result<(), sqlx::Error> {
    let reset_count = sqlx::query(
        "UPDATE affidavit_screening_submissions
         SET generic_verification_state = 'queued', updated_at = NOW()
         WHERE generic_verification_state = 'running'
           AND updated_at < NOW() - INTERVAL '10 minutes'",
    )
    .execute(pool)
    .await?
    .rows_affected();

    if reset_count > 0 {
        warn!(
            reset_count,
            "Requeued stale 'running' generic lawyer verifications"
        );
    }
    Ok(())
}

async fn process_queued_verifications(pool: &PgPool) -> Result<(), sqlx::Error> {
    // 1. Recover stale running verifications
    if let Err(e) = recover_stale_running_verifications(pool).await {
        error!(error = ?e, "Failed to recover stale running verifications");
    }

    // 2. Atomically dequeue and mark items as 'running' inside a transaction
    let items_to_process = {
        let mut tx = pool.begin().await?;

        let rows = sqlx::query(
            "SELECT id, lawyer_id, full_name, country, lawyer_registry_website
             FROM affidavit_screening_submissions
             WHERE generic_verification_state = 'queued'
             ORDER BY id ASC
             LIMIT 5
             FOR UPDATE SKIP LOCKED",
        )
        .fetch_all(&mut *tx)
        .await?;

        if rows.is_empty() {
            tx.commit().await?;
            return Ok(());
        }

        let mut queued_items = Vec::new();
        for row in rows {
            let submission_id: i64 = row.get("id");
            let lawyer_id: Option<i32> = row.get("lawyer_id");
            let full_name: String = row.get("full_name");
            let country: String = row.get("country");
            let registry_website: Option<String> = row.get("lawyer_registry_website");

            sqlx::query(
                "UPDATE affidavit_screening_submissions
                 SET generic_verification_state = 'running', updated_at = NOW()
                 WHERE id = $1",
            )
            .bind(submission_id)
            .execute(&mut *tx)
            .await?;

            queued_items.push(QueuedVerificationRow {
                id: submission_id,
                lawyer_id,
                full_name,
                country,
                lawyer_registry_website: registry_website,
            });
        }

        tx.commit().await?;
        queued_items
    };

    // 3. Execute scraping and record results
    for queued_item in items_to_process {
        let result = verify_generic_lawyer(
            &queued_item.full_name,
            &queued_item.country,
            queued_item.lawyer_registry_website.as_deref(),
        )
        .await;

        // Update database with verification outcome
        sqlx::query(
            "UPDATE affidavit_screening_submissions
             SET generic_verification_state = 'completed',
                 generic_verification_matched = $1,
                 generic_verification_confidence = $2,
                 generic_verification_source_url = $3,
                 generic_verification_checked_at = NOW(),
                 updated_at = NOW()
             WHERE id = $4",
        )
        .bind(result.matched)
        .bind(result.confidence)
        .bind(&result.source_url)
        .bind(queued_item.id)
        .execute(pool)
        .await?;

        // Write structured audit log
        log_event(
            pool,
            LogEventParams {
                category: "auth",
                event_type: "auth.lawyer_generic_verification_checked",
                severity: "info",
                actor_user_id: queued_item.lawyer_id,
                actor_npub: None,
                actor_role: None,
                message: "Generic lawyer web verification processed",
                details: Some(json!({
                    "submission_id": queued_item.id,
                    "full_name": queued_item.full_name,
                    "country": queued_item.country,
                    "matched": result.matched,
                    "confidence": result.confidence,
                    "source_url": result.source_url,
                    "method": "generic_web_search"
                })),
            },
        )
        .await;

        info!(
            id = queued_item.id,
            matched = result.matched,
            confidence = result.confidence,
            "Completed generic lawyer verification for submission"
        );
    }

    Ok(())
}
