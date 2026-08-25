//! Async background worker that polls for queued certificate-screening tasks,
//! runs ONNX inference, and writes results back to the database.

use std::sync::Arc;
use std::time::Duration;

use sqlx::PgPool;
use tokio_util::sync::CancellationToken;
use tracing::{error, info, warn};

use super::screening_inference::{InferenceClient, InferenceOutcome};
use crate::components::api::aws::presign_document_key;
use crate::components::services::storage;

const POLL_MS: u64 = 2_000;
const TIMEOUT_SECS: u64 = 90;
const MAX_CONCURRENCY: u32 = 1;
const MAX_REQUEUE_ATTEMPTS: i32 = 3;

#[derive(sqlx::FromRow)]
struct SubmissionRow {
    id: i64,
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
pub async fn reconcile_stuck_screening_submissions(
    pool: &PgPool,
) -> Result<(u64, u64), sqlx::Error> {
    let max_attempts = std::env::var("SCREENING_MAX_REQUEUE_ATTEMPTS")
        .ok()
        .and_then(|v| v.parse::<i32>().ok())
        .unwrap_or(MAX_REQUEUE_ATTEMPTS);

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
        info!(
            requeued,
            "[screening] requeued submissions stuck at 'running' from a previous process"
        );
    }
    if gave_up > 0 {
        warn!(gave_up, max_attempts, "[screening] gave up on submissions stuck at 'running' after exceeding requeue attempts");
    }
    Ok((requeued, gave_up))
}

/// Start the screening background worker. Returns a handle the caller can await after
/// cancelling `shutdown` to block process exit until any in-flight submission finishes
/// writing its result — otherwise a restart mid-inference abandons the row at `running`.
pub fn start_screening_worker<C: InferenceClient + 'static>(
    pool: PgPool,
    client: Arc<C>,
    shutdown: CancellationToken,
) -> tokio::task::JoinHandle<()> {
    let poll_ms = std::env::var("SCREENING_WORKER_POLL_MS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(POLL_MS);
    let timeout_secs = std::env::var("SCREENING_INFERENCE_TIMEOUT_SECS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(TIMEOUT_SECS);
    let max_concurrency = std::env::var("SCREENING_MAX_CONCURRENCY")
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
        "[screening] worker started (poll={}ms, timeout={}s, concurrency={})",
        poll_ms, timeout_secs, max_concurrency
    );
    loop {
        if shutdown.is_cancelled() {
            info!("[screening] shutdown requested — worker exiting (no in-flight submission to drain)");
            break;
        }
        match dequeue_and_process(&pool, &client, timeout_secs, max_concurrency).await {
            // dequeue_and_process awaits every spawned job to completion before returning,
            // so reaching here means nothing is in flight — safe to sleep/re-check or exit.
            Ok(0) => {
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_millis(poll_ms)) => {}
                    _ = shutdown.cancelled() => {
                        info!("[screening] shutdown requested — worker exiting");
                        break;
                    }
                }
            }
            Ok(_) => {}
            Err(e) => {
                error!("[screening] worker error: {e}");
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_millis(poll_ms * 2)) => {}
                    _ = shutdown.cancelled() => {
                        info!("[screening] shutdown requested — worker exiting");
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

    if rows.is_empty() {
        return Ok(0);
    }
    let count = rows.len() as u32;

    let mut handles = Vec::with_capacity(rows.len());
    for row in rows {
        let pool_c = pool.clone();
        let client_c = Arc::clone(client);
        handles.push(tokio::spawn(async move {
            process_one(pool_c, client_c, row.id, row.certificate_key, timeout_secs).await;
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
    certificate_key: String,
    timeout_secs: u64,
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
        let url = presign_document_key(&certificate_key, storage::document_bucket())
            .await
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
        Ok(_) => info!(
            "[screening] id={id} → {safe_label} ({confidence:.2}) | observed: {}",
            outcome.observed
        ),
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

    if let Err(e) = res {
        error!("[screening] id={id} mark_failed DB error: {e}");
    }
}

fn sanitize_label(raw: &str) -> String {
    match raw.trim() {
        "certificate_of_indigency" => "certificate_of_indigency".into(),
        "not_certificate_of_indigency" => "not_certificate_of_indigency".into(),
        _ => "unknown".into(),
    }
}

/// Proves the shutdown behavior end to end against a real Postgres pool and the real
/// worker loop, substituting a slow fake `InferenceClient` for the actual ONNX model
/// (per the "allows test substitution" comment on the trait). Requires `DATABASE_URL_TEST`
/// (or `DATABASE_URL`) to point at a disposable database — never point this at the shared
/// dev DB, since it inserts and deletes a `screening_submissions` row.
#[cfg(test)]
mod graceful_shutdown_tests {
    use super::*;
    use std::time::Instant;

    struct SlowMockClient {
        delay: Duration,
    }

    impl InferenceClient for SlowMockClient {
        async fn classify_certificate(
            &self,
            _presigned_url: &str,
        ) -> Result<InferenceOutcome, super::super::screening_inference::InferenceError> {
            tokio::time::sleep(self.delay).await;
            Ok(InferenceOutcome {
                observed: "test document".into(),
                label: "certificate_of_indigency".into(),
                confidence: 0.97,
                reason: "mock".into(),
                extra: Default::default(),
            })
        }

        async fn classify_affidavit_bytes(
            &self,
            _img_bytes: Vec<u8>,
        ) -> Result<InferenceOutcome, super::super::screening_inference::InferenceError> {
            unimplemented!("not exercised by this test")
        }
    }

    // Opt-in only: CI's code-quality job runs `cargo test` with no DB or Docker (see
    // CLAUDE.md), and this test inserts/deletes a row, so it must never silently fall back
    // to whatever DATABASE_URL happens to be set (that could be the shared dev DB). Run
    // with `cargo test -- --ignored` after pointing DATABASE_URL_TEST at a disposable
    // instance.
    #[tokio::test]
    #[ignore = "requires DATABASE_URL_TEST pointed at a disposable Postgres instance"]
    async fn worker_drains_in_flight_job_instead_of_abandoning_it() {
        // Best-effort: surfaces the worker's own tracing logs (info!/warn! from
        // screening_processor.rs itself) alongside this test's own narration when run with
        // `--nocapture`. Ignored if a subscriber's already installed elsewhere.
        let _ = tracing_subscriber::fmt().with_test_writer().try_init();

        println!("\n=== graceful shutdown test: worker_drains_in_flight_job_instead_of_abandoning_it ===");

        let db_url = std::env::var("DATABASE_URL_TEST")
            .expect("set DATABASE_URL_TEST to a disposable Postgres instance to run this test");
        println!("[setup] connecting to test database...");

        let pool = PgPool::connect(&db_url)
            .await
            .expect("failed to connect to test database");
        println!("[setup] connected");

        let (client_id, lawyer_id): (i32, i32) = sqlx::query_as("SELECT id, id FROM users LIMIT 1")
            .fetch_one(&pool)
            .await
            .expect("test DB needs at least one row in users to satisfy screening_submissions FKs");

        let row: (i64,) = sqlx::query_as(
            "INSERT INTO screening_submissions (client_id, lawyer_id, certificate_key, processing_state) \
             VALUES ($1, $2, 'https://example.com/fake-cert.jpg', 'queued') \
             RETURNING id",
        )
        .bind(client_id)
        .bind(lawyer_id)
        .fetch_one(&pool)
        .await
        .expect("failed to insert test submission");
        let submission_id = row.0;
        println!("[setup] inserted submission id={submission_id}, processing_state=queued");

        let shutdown = CancellationToken::new();
        let client = Arc::new(SlowMockClient {
            delay: Duration::from_secs(3),
        });
        println!("[setup] starting real worker with a mock inference client (3s artificial delay)");
        let start = Instant::now();
        let handle = start_screening_worker(pool.clone(), client, shutdown.clone());

        // Give the worker time to dequeue the row and flip it to 'running' before we
        // request shutdown — otherwise we'd just be testing the idle-poll path.
        println!("[wait]  polling every 100ms for processing_state to flip to 'running'...");
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let (state,): (String,) =
                sqlx::query_as("SELECT processing_state FROM screening_submissions WHERE id = $1")
                    .bind(submission_id)
                    .fetch_one(&pool)
                    .await
                    .unwrap();
            if state == "running" {
                println!(
                    "[wait]  → submission is now RUNNING ({:?} after worker start)",
                    start.elapsed()
                );
                break;
            }
            assert!(
                Instant::now() < deadline,
                "worker never picked up the queued submission"
            );
            tokio::time::sleep(Duration::from_millis(100)).await;
        }

        let cancel_at = Instant::now();
        println!("[shutdown] submission is mid-review — requesting shutdown RIGHT NOW");
        shutdown.cancel();

        // The worker must not exit until the in-flight job (3s mock delay) finishes —
        // that's the whole point of graceful shutdown. A `join()` that returns before the
        // delay elapses means the shutdown logic dropped the in-flight job instead of
        // draining it.
        tokio::time::timeout(Duration::from_secs(10), handle)
            .await
            .expect("timed out waiting for worker to drain")
            .expect("worker task panicked");
        let drained_after = cancel_at.elapsed();
        println!("[shutdown] worker exited {drained_after:?} after the shutdown signal");
        assert!(
            drained_after >= Duration::from_millis(2500),
            "worker exited after only {drained_after:?} — it abandoned the in-flight job instead of draining it"
        );
        println!("[check]  ✓ worker waited for the in-flight job instead of dropping it");

        let (final_state,): (String,) =
            sqlx::query_as("SELECT processing_state FROM screening_submissions WHERE id = $1")
                .bind(submission_id)
                .fetch_one(&pool)
                .await
                .unwrap();
        println!("[check]  submission {submission_id} final processing_state = {final_state}");
        assert_eq!(
            final_state, "completed",
            "in-flight submission should finish and write its result, not end up stuck or failed"
        );
        println!("[check]  ✓ submission completed instead of getting stuck or failed");

        sqlx::query("DELETE FROM screening_submissions WHERE id = $1")
            .bind(submission_id)
            .execute(&pool)
            .await
            .ok();
        println!("[cleanup] test row {submission_id} deleted");
        println!("=== PASSED ===\n");
    }
}
