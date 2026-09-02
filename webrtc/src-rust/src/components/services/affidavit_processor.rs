//! Async background worker that polls for queued affidavit-screening tasks,
//! runs Gemma OCR + compliance checks, and writes results back to the database.

use std::sync::Arc;
use std::time::Duration;

use sqlx::PgPool;
use tokio_util::sync::CancellationToken;
use tracing::{error, info, warn};

use super::affidavit_inference::run_affidavit_screening;
use super::screening_inference::InferenceClient;

const POLL_MS: u64 = 2_000;
const TIMEOUT_SECS: u64 = 240;
const MAX_CONCURRENCY: u32 = 1;
const MAX_REQUEUE_ATTEMPTS: i32 = 3;

#[derive(sqlx::FromRow)]
struct AffidavitRow {
    id: i64,
    affidavit_key: String,
    full_name: String,
}

#[derive(sqlx::FromRow)]
struct RequeueRow {
    gave_up: bool,
}

/// Resets any submission left at `running` by a previous process instance (crash, deploy,
/// restart) back to `queued` so the current worker's next poll picks it back up. Safe to
/// call unconditionally on boot: a fresh process, by definition, isn't currently running
/// anything, so any `running` row at this point is necessarily orphaned, not in-flight.
///
/// Bounded by `requeue_count`: after `MAX_REQUEUE_ATTEMPTS` requeues without ever reaching
/// `completed`, the row is marked `failed` instead — otherwise a submission that crashes
/// the worker on every attempt (corrupt file, pathological input) would loop forever
/// across every future restart rather than surfacing as a visible failure.
pub async fn reconcile_stuck_affidavit_submissions(
    pool: &PgPool,
) -> Result<(u64, u64), sqlx::Error> {
    let max_attempts = std::env::var("AFFIDAVIT_MAX_REQUEUE_ATTEMPTS")
        .ok()
        .and_then(|v| v.parse::<i32>().ok())
        .unwrap_or(MAX_REQUEUE_ATTEMPTS);

    let rows: Vec<RequeueRow> = sqlx::query_as(
        "UPDATE affidavit_screening_submissions SET \
            processing_state = CASE WHEN requeue_count >= $1 THEN 'failed' ELSE 'queued' END, \
            processing_error  = CASE WHEN requeue_count >= $1 \
                                     THEN 'Exceeded maximum restart-requeue attempts (worker crashed while processing this submission repeatedly)' \
                                     ELSE processing_error END, \
            requeue_count = requeue_count + 1, \
            updated_at    = NOW() \
         WHERE processing_state = 'running' \
         RETURNING (requeue_count >= $1) AS gave_up",
    )
    .bind(max_attempts)
    .fetch_all(pool)
    .await?;

    let gave_up = rows.iter().filter(|r| r.gave_up).count() as u64;
    let requeued = rows.len() as u64 - gave_up;

    if requeued > 0 {
        info!(
            requeued,
            "[affidavit] requeued submissions stuck at 'running' from a previous process"
        );
    }
    if gave_up > 0 {
        warn!(gave_up, max_attempts, "[affidavit] gave up on submissions stuck at 'running' after exceeding requeue attempts");
    }
    Ok((requeued, gave_up))
}

/// Start the affidavit screening background worker. Returns a handle the caller can await
/// after cancelling `shutdown` to block process exit until any in-flight submission finishes
/// writing its result — otherwise a restart mid-inference abandons the row at `running`.
pub fn start_affidavit_worker<C: InferenceClient + 'static>(
    pool: PgPool,
    client: Arc<C>,
    shutdown: CancellationToken,
) -> tokio::task::JoinHandle<()> {
    let poll_ms = std::env::var("AFFIDAVIT_WORKER_POLL_MS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(POLL_MS);
    let timeout_secs = std::env::var("AFFIDAVIT_INFERENCE_TIMEOUT_SECS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(TIMEOUT_SECS);
    let max_concurrency = std::env::var("AFFIDAVIT_MAX_CONCURRENCY")
        .ok()
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or(MAX_CONCURRENCY);

    tokio::spawn(async move {
        worker_loop(
            pool,
            client,
            poll_ms,
            timeout_secs,
            max_concurrency,
            shutdown,
        )
        .await;
    })
}

async fn worker_loop<C: InferenceClient + 'static>(
    pool: PgPool,
    client: Arc<C>,
    poll_ms: u64,
    timeout_secs: u64,
    max_concurrency: u32,
    shutdown: CancellationToken,
) {
    info!(
        "[affidavit] worker started (poll={}ms, timeout={}s, concurrency={})",
        poll_ms, timeout_secs, max_concurrency
    );
    loop {
        if shutdown.is_cancelled() {
            info!("[affidavit] shutdown requested — worker exiting (no in-flight submission to drain)");
            break;
        }
        match dequeue_and_process(&pool, &client, timeout_secs, max_concurrency).await {
            // dequeue_and_process awaits every spawned job to completion before returning,
            // so reaching here means nothing is in flight — safe to sleep/re-check or exit.
            Ok(0) => {
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_millis(poll_ms)) => {}
                    _ = shutdown.cancelled() => {
                        info!("[affidavit] shutdown requested — worker exiting");
                        break;
                    }
                }
            }
            Ok(_) => {}
            Err(e) => {
                error!("[affidavit] worker error: {e}");
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_millis(poll_ms * 2)) => {}
                    _ = shutdown.cancelled() => {
                        info!("[affidavit] shutdown requested — worker exiting");
                        break;
                    }
                }
            }
        }
    }
}

async fn dequeue_and_process<C: InferenceClient + 'static>(
    pool: &PgPool,
    client: &Arc<C>,
    timeout_secs: u64,
    max_concurrency: u32,
) -> Result<u32, sqlx::Error> {
    let rows: Vec<AffidavitRow> = sqlx::query_as(
        "SELECT id, affidavit_key, full_name \
         FROM   affidavit_screening_submissions \
         WHERE  processing_state = 'queued' \
         ORDER  BY created_at \
         LIMIT  $1 \
         FOR UPDATE SKIP LOCKED",
    )
    .bind(max_concurrency as i64)
    .fetch_all(pool)
    .await?;

    if rows.is_empty() {
        return Ok(0);
    }
    let count = rows.len() as u32;

    let mut handles = Vec::with_capacity(rows.len());
    for row in rows {
        let pool_c = pool.clone();
        let client_c = Arc::clone(client);
        handles.push(tokio::spawn(async move {
            process_one(
                pool_c,
                client_c,
                row.id,
                row.affidavit_key,
                row.full_name,
                timeout_secs,
            )
            .await;
        }));
    }
    for h in handles {
        let _ = h.await;
    }
    Ok(count)
}

async fn process_one<C: InferenceClient>(
    pool: PgPool,
    client: Arc<C>,
    id: i64,
    affidavit_key: String,
    full_name: String,
    timeout_secs: u64,
) {
    // Write processing_state = 'running' and pre-populate compliance_fields with all
    // 9 fields set to JSON null. The frontend polls this and renders an amber "Checking…"
    // spinner for each null field, giving live checkpoint visibility during the long OCR wait.
    let pending_fields = serde_json::json!({
        "opening_declaration": null,
        "clause_1_identity":   null,
        "clause_2_standing":   null,
        "clause_3_purpose":    null,
        "clause_4_oath":       null,
        "closing":             null,
        "signature_block":     null,
        "notary_jurat":        null,
        "notary_registry":     null,
        "_seal_detection":     null,
    });

    if let Err(e) = sqlx::query(
        "UPDATE affidavit_screening_submissions \
         SET processing_state = 'running', \
             compliance_fields = $2, \
             updated_at        = NOW() \
         WHERE id = $1",
    )
    .bind(id)
    .bind(&pending_fields)
    .execute(&pool)
    .await
    {
        error!("[affidavit] id={id} could not mark processing: {e}");
        return;
    }

    let result = tokio::time::timeout(
        Duration::from_secs(timeout_secs),
        run_affidavit_screening(client.as_ref(), &affidavit_key, &full_name),
    )
    .await;

    match result {
        Ok(Ok(outcome)) => write_success(&pool, id, &outcome).await,
        Ok(Err(e)) => {
            warn!("[affidavit] id={id} inference failed: {e}");
            mark_failed(&pool, id, &e.to_string()).await;
        }
        Err(_) => {
            warn!("[affidavit] id={id} inference timed out");
            mark_failed(&pool, id, "inference timed out").await;
        }
    }
}

async fn write_success(
    pool: &PgPool,
    id: i64,
    outcome: &super::affidavit_inference::AffidavitComplianceOutcome,
) {
    let safe_label = sanitize_label(&outcome.label);
    let confidence = outcome.confidence.clamp(0.0, 1.0);
    let mut fields_json = serde_json::to_value(&outcome.fields).ok();
    if let Some(obj) = fields_json.as_mut().and_then(|value| value.as_object_mut()) {
        let seal_value = outcome
            .seal_detection
            .as_ref()
            .and_then(|seal| serde_json::to_value(seal).ok())
            .unwrap_or(serde_json::Value::Null);
        obj.insert("_seal_detection".to_string(), seal_value);
    }

    let res = sqlx::query(
        "UPDATE affidavit_screening_submissions \
         SET    processing_state          = $1, \
                classification_label      = $2, \
                classification_confidence = $3, \
                compliance_fields         = $4, \
                updated_at                = NOW() \
         WHERE  id = $5",
    )
    .bind("completed")
    .bind(&safe_label)
    .bind(confidence)
    .bind(&fields_json)
    .bind(id)
    .execute(pool)
    .await;

    match res {
        Ok(_) => info!(
            "[affidavit] id={id} → {safe_label} ({confidence:.2}) | reason: {}",
            outcome.reason
        ),
        Err(e) => error!("[affidavit] id={id} write_success DB error: {e}"),
    }
}

async fn mark_failed(pool: &PgPool, id: i64, cause: &str) {
    let safe_cause: String = cause.chars().take(500).collect();
    // Also reset compliance_fields to NULL so the frontend doesn't display stale
    // amber "Checking…" spinners — those null values were written at 'running' time
    // and are meaningless once we know the job failed without producing results.
    let res = sqlx::query(
        "UPDATE affidavit_screening_submissions \
         SET processing_state  = 'failed', \
             processing_error  = $1, \
             compliance_fields = NULL, \
             updated_at        = NOW() \
         WHERE id = $2",
    )
    .bind(&safe_cause)
    .bind(id)
    .execute(pool)
    .await;

    if let Err(e) = res {
        error!("[affidavit] id={id} mark_failed DB error: {e}");
    }
}

fn sanitize_label(raw: &str) -> String {
    match raw.trim() {
        "affidavit_compliant" => "affidavit_compliant".into(),
        "affidavit_non_compliant" => "affidavit_non_compliant".into(),
        "affidavit_unreadable" => "affidavit_unreadable".into(),
        _ => "unknown".into(),
    }
}
