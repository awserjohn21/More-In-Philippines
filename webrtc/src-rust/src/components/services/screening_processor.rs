//! Async background worker that polls for queued certificate-screening tasks,
//! runs ONNX inference, and writes results back to the database.

use std::sync::Arc;
use std::time::Duration;

use sqlx::PgPool;
use tracing::{error, info, warn};

use crate::components::api::aws::presign_document_key;
use super::screening_inference::{InferenceClient, InferenceOutcome};

const POLL_MS:             u64 = 2_000;
const TIMEOUT_SECS:        u64 = 90;
const MAX_CONCURRENCY:     u32 = 1;
const MAX_REQUEUE_ATTEMPTS: i32 = 3;

#[derive(sqlx::FromRow)]
struct SubmissionRow {
    id:              i64,
    certificate_key: String,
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
pub async fn reconcile_stuck_screening_submissions(pool: &PgPool) -> Result<(u64, u64), sqlx::Error> {
    let max_attempts = std::env::var("SCREENING_MAX_REQUEUE_ATTEMPTS")
        .ok().and_then(|v| v.parse::<i32>().ok()).unwrap_or(MAX_REQUEUE_ATTEMPTS);

    let rows: Vec<RequeueRow> = sqlx::query_as(
        "UPDATE screening_submissions SET \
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
        info!(requeued, "[screening] requeued submissions stuck at 'running' from a previous process");
    }
    if gave_up > 0 {
        warn!(gave_up, max_attempts, "[screening] gave up on submissions stuck at 'running' after exceeding requeue attempts");
    }
    Ok((requeued, gave_up))
}

/// Start the screening background worker.
pub fn start_screening_worker<C: InferenceClient + 'static>(pool: PgPool, client: Arc<C>) {
    let poll_ms = std::env::var("SCREENING_WORKER_POLL_MS")
        .ok().and_then(|v| v.parse::<u64>().ok()).unwrap_or(POLL_MS);
    let timeout_secs = std::env::var("SCREENING_INFERENCE_TIMEOUT_SECS")
        .ok().and_then(|v| v.parse::<u64>().ok()).unwrap_or(TIMEOUT_SECS);
    let max_concurrency = std::env::var("SCREENING_MAX_CONCURRENCY")
        .ok().and_then(|v| v.parse::<u32>().ok()).unwrap_or(MAX_CONCURRENCY);

    tokio::spawn(async move {
        worker_loop(pool, client, poll_ms, timeout_secs, max_concurrency).await;
    });
}

async fn worker_loop<C: InferenceClient + 'static>(
    pool:            PgPool,
    client:          Arc<C>,
    poll_ms:         u64,
    timeout_secs:    u64,
    max_concurrency: u32,
) {
    info!("[screening] worker started (poll={}ms, timeout={}s, concurrency={})",
          poll_ms, timeout_secs, max_concurrency);
    loop {
        match dequeue_and_process(&pool, &client, timeout_secs, max_concurrency).await {
            Ok(0)  => tokio::time::sleep(Duration::from_millis(poll_ms)).await,
            Ok(_)  => {}
            Err(e) => {
                error!("[screening] worker error: {e}");
                tokio::time::sleep(Duration::from_millis(poll_ms * 2)).await;
            }
        }
    }
}

async fn dequeue_and_process<C: InferenceClient + 'static>(
    pool:            &PgPool,
    client:          &Arc<C>,
    timeout_secs:    u64,
    max_concurrency: u32,
) -> Result<u32, sqlx::Error> {
    let rows: Vec<SubmissionRow> = sqlx::query_as(
        "SELECT id, certificate_key \
         FROM   screening_submissions \
         WHERE  processing_state = 'queued' \
         ORDER  BY created_at \
         LIMIT  $1 \
         FOR UPDATE SKIP LOCKED",
    )
    .bind(max_concurrency as i64)
    .fetch_all(pool)
    .await?;

    if rows.is_empty() { return Ok(0); }
    let count = rows.len() as u32;

    let mut handles = Vec::with_capacity(rows.len());
    for row in rows {
        let pool_c   = pool.clone();
        let client_c = Arc::clone(client);
        handles.push(tokio::spawn(async move {
            process_one(pool_c, client_c, row.id, row.certificate_key, timeout_secs).await;
        }));
    }
    for h in handles { let _ = h.await; }
    Ok(count)
}

async fn process_one<C: InferenceClient>(
    pool:            PgPool,
    client:          Arc<C>,
    id:              i64,
    certificate_key: String,
    timeout_secs:    u64,
) {
    if let Err(e) = sqlx::query(
        "UPDATE screening_submissions \
         SET processing_state='running', updated_at=NOW() \
         WHERE id=$1",
    )
    .bind(id)
    .execute(&pool)
    .await
    {
        error!("[screening] id={id} could not mark processing: {e}");
        return;
    }

    let result: Result<InferenceOutcome, String> = async {
        let url = presign_document_key(&certificate_key).await
            .map_err(|e| format!("presign: {e}"))?;
        tokio::time::timeout(
            Duration::from_secs(timeout_secs),
            client.classify_certificate(&url),
        )
        .await
        .map_err(|_| "inference timed out".to_string())?
        .map_err(|e| e.to_string())
    }
    .await;

    match result {
        Ok(outcome) => write_success(&pool, id, &outcome).await,
        Err(e) => {
            warn!("[screening] id={id} failed: {e}");
            mark_failed(&pool, id, &e).await;
        }
    }
}

async fn write_success(pool: &PgPool, id: i64, outcome: &InferenceOutcome) {
    let safe_label = sanitize_label(&outcome.label);
    let confidence = outcome.confidence.clamp(0.0, 1.0);

    let res = sqlx::query(
        "UPDATE screening_submissions \
         SET    processing_state      = $1, \
                classification_label      = $2, \
                classification_confidence = $3, \
                updated_at                = NOW() \
         WHERE  id = $4",
    )
    .bind("completed")
    .bind(&safe_label)
    .bind(confidence)
    .bind(id)
    .execute(pool)
    .await;

    match res {
        Ok(_)  => info!("[screening] id={id} → {safe_label} ({confidence:.2}) | observed: {}", outcome.observed),
        Err(e) => error!("[screening] id={id} write_success DB error: {e}"),
    }
}

async fn mark_failed(pool: &PgPool, id: i64, cause: &str) {
    let safe_cause: String = cause.chars().take(500).collect();
    let res = sqlx::query(
        "UPDATE screening_submissions \
         SET processing_state = 'failed', \
             processing_error = $1, \
             updated_at       = NOW() \
         WHERE id = $2",
    )
    .bind(&safe_cause)
    .bind(id)
    .execute(pool)
    .await;

    if let Err(e) = res { error!("[screening] id={id} mark_failed DB error: {e}"); }
}

fn sanitize_label(raw: &str) -> String {
    match raw.trim() {
        "certificate_of_indigency"     => "certificate_of_indigency".into(),
        "not_certificate_of_indigency" => "not_certificate_of_indigency".into(),
        _                              => "unknown".into(),
    }
}
