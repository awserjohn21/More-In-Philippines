//! Background worker that sends each new support ticket to the reporter's own MoreInLaw - Offline
//! phone, sealed so only they can read it, with retry/backoff. A reporter who filed a bug or idea
//! and never gets a draft on their phone is hitting this worker: it is not configured
//! (`HOST_OPERATOR_NSEC` unset), the relays refused the message, or the reporter has no npub.
//!
//! Same dequeue/backoff shape as `nostr_badge_outbox` (poll, claim a batch with
//! `FOR UPDATE SKIP LOCKED`, exponential backoff, abandon after `max_attempts`), applied to
//! `support_tickets.vd_delivery_status` (migration 090). `POST /api/tickets` never waits on any of
//! this: it inserts the row as `pending` and returns.
//!
//! Runtime `sqlx::query` rather than `query!`: nothing here needs the compile-time schema check,
//! and it keeps this worker out of the `.sqlx` offline cache.

use std::sync::atomic::{AtomicBool, Ordering};

use nostr_sdk::prelude::*;
use rand::Rng;
use serde_json::Value;
use sqlx::PgPool;
use tracing::{error, info, warn};

use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::chunk_store::fetch_latest;
use crate::components::services::nostr_keys::host_operator_keys;
use crate::components::services::vd_report::{build_gift_wrap, relays, rumor_content, ReportInput};

const POLL_MS: u64 = 30_000;
const BATCH: i64 = 10;
const MAX_ATTEMPTS: i32 = 8;
const MAX_BACKOFF_SECS: i64 = 3_600;
const INTER_REQUEST_PAUSE_MS: u64 = 200;

#[derive(sqlx::FromRow)]
struct TicketRow {
    id: i64,
    title: String,
    body: String,
    severity: String,
    attached_logs: Option<Value>,
    reporter_user_id: Option<i32>,
    vd_delivery_attempts: i32,
}

enum SendError {
    Unconfigured,
    NoNpub,
    Permanent(String),
    Retryable(String),
}

/// Starts the worker. Runs unconditionally and resolves whether the Host key is configured per
/// sweep, so an unconfigured instance (dev, CI) idles instead of failing.
pub fn start_vd_report_outbox_worker(pool: PgPool) {
    let poll_ms = env_or("VD_REPORT_OUTBOX_POLL_MS", POLL_MS);
    let batch = env_or("VD_REPORT_OUTBOX_BATCH", BATCH);
    let max_attempts = env_or("VD_REPORT_OUTBOX_MAX_ATTEMPTS", MAX_ATTEMPTS);
    tokio::spawn(async move {
        worker_loop(pool, poll_ms, batch, max_attempts).await;
    });
}

fn env_or<T: std::str::FromStr>(name: &str, default: T) -> T {
    std::env::var(name)
        .ok()
        .and_then(|v| v.parse::<T>().ok())
        .unwrap_or(default)
}

async fn worker_loop(pool: PgPool, poll_ms: u64, batch: i64, max_attempts: i32) {
    info!(
        "[vd_report_outbox] worker started (poll={}ms, batch={}, max_attempts={})",
        poll_ms, batch, max_attempts
    );

    // A crash mid-delivery would otherwise strand rows in `in_flight` forever.
    match sqlx::query(
        "UPDATE support_tickets SET vd_delivery_status = 'pending'
         WHERE vd_delivery_status = 'in_flight'",
    )
    .execute(&pool)
    .await
    {
        Ok(r) if r.rows_affected() == 0 => {}
        Ok(r) => warn!(
            "[vd_report_outbox] reset {} stranded in_flight ticket(s) to pending on startup",
            r.rows_affected()
        ),
        Err(e) => error!("[vd_report_outbox] failed to reset stranded in_flight rows: {e}"),
    }

    loop {
        match sweep(&pool, batch, max_attempts, poll_ms).await {
            Ok(0) => tokio::time::sleep(std::time::Duration::from_millis(poll_ms)).await,
            Ok(_) => {}
            Err(e) => {
                error!("[vd_report_outbox] sweep failed: {e}");
                tokio::time::sleep(std::time::Duration::from_millis(poll_ms * 2)).await;
            }
        }
    }
}

async fn sweep(
    pool: &PgPool,
    batch: i64,
    max_attempts: i32,
    poll_ms: u64,
) -> Result<usize, sqlx::Error> {
    // Without a Host key nothing can be signed: leave every pending ticket untouched rather than
    // claim, revert and re-claim it in a hot loop.
    if !configured_from(std::env::var("HOST_OPERATOR_NSEC").ok().as_deref()) {
        if !UNCONFIGURED_LOGGED.swap(true, Ordering::Relaxed) {
            info!("[vd_report_outbox] HOST_OPERATOR_NSEC not set -- tickets wait until it is");
        }
        return Ok(0);
    }

    let rows: Vec<TicketRow> = sqlx::query_as(
        "UPDATE support_tickets SET
            vd_delivery_status = 'in_flight',
            vd_last_attempt_at = NOW(),
            vd_delivery_attempts = vd_delivery_attempts + 1
         WHERE id IN (
             SELECT id FROM support_tickets
             WHERE vd_delivery_status IN ('pending', 'failed')
               AND vd_next_attempt_at <= NOW()
             ORDER BY vd_next_attempt_at
             LIMIT $1
             FOR UPDATE SKIP LOCKED
         )
         RETURNING id, title, body, severity, attached_logs, reporter_user_id,
                   vd_delivery_attempts",
    )
    .bind(batch)
    .fetch_all(pool)
    .await?;

    let count = rows.len();
    for row in rows {
        deliver_one(pool, row, max_attempts, poll_ms).await;
        tokio::time::sleep(std::time::Duration::from_millis(INTER_REQUEST_PAUSE_MS)).await;
    }
    Ok(count)
}

async fn deliver_one(pool: &PgPool, row: TicketRow, max_attempts: i32, poll_ms: u64) {
    let outcome = send(pool, &row).await;
    let attempts = row.vd_delivery_attempts;
    let result = match outcome {
        Ok(event_id) => {
            let r = set_status(pool, row.id, "delivered", None).await;
            if r.is_ok() {
                audit(
                    pool,
                    &row,
                    "ticket.vd_report_delivered",
                    "info",
                    "Ticket sent to the reporter's MIL - Offline",
                    serde_json::json!({ "event_id": event_id }),
                )
                .await;
            }
            r
        }
        Err(SendError::NoNpub) => set_status(pool, row.id, "no_npub", None).await,
        Err(SendError::Unconfigured) => revert_to_pending(pool, row.id, poll_ms).await,
        Err(err) => {
            let (message, permanent) = match err {
                SendError::Permanent(m) => (m, true),
                SendError::Retryable(m) => (m, false),
                _ => unreachable!("handled above"),
            };
            if permanent || attempts >= max_attempts {
                warn!(
                    ticket_id = row.id,
                    attempts, permanent, "[vd_report_outbox] giving up on this ticket"
                );
                let r = set_status(pool, row.id, "abandoned", Some(&message)).await;
                if r.is_ok() {
                    audit(
                        pool,
                        &row,
                        "ticket.vd_delivery_abandoned",
                        "warning",
                        "Gave up sending a ticket to the reporter's MIL - Offline",
                        serde_json::json!({ "attempts": attempts, "reason": message }),
                    )
                    .await;
                }
                r
            } else {
                let backoff = backoff_secs(attempts);
                warn!(
                    ticket_id = row.id,
                    attempts, backoff, "[vd_report_outbox] delivery failed, will retry"
                );
                mark_failed(pool, row.id, &message, backoff).await
            }
        }
    };
    if let Err(e) = result {
        error!(error = ?e, ticket_id = row.id, "[vd_report_outbox] failed to record the outcome");
    }
}

async fn send(pool: &PgPool, row: &TicketRow) -> Result<String, SendError> {
    let npub = reporter_npub(pool, row.reporter_user_id)
        .await
        .map_err(|e| SendError::Retryable(format!("reporter lookup failed: {e}")))?
        .ok_or(SendError::NoNpub)?;
    let receiver = PublicKey::from_bech32(&npub).map_err(|_| SendError::NoNpub)?;
    let keys = host_operator_keys().ok_or(SendError::Unconfigured)?;

    // A pointer that can't be read just means the phone syncs on its own schedule.
    let chunk_sha = fetch_latest().await.ok().flatten().map(|l| l.ad_sha);
    let content = rumor_content(
        &ReportInput {
            ticket_id: row.id,
            title: &row.title,
            body: &row.body,
            severity: &row.severity,
            attached_logs: row.attached_logs.as_ref(),
        },
        chunk_sha.as_deref(),
    );
    let wrap = build_gift_wrap(&keys, &receiver, &content).map_err(SendError::Permanent)?;
    publish(&keys, wrap).await
}

async fn reporter_npub(pool: &PgPool, user_id: Option<i32>) -> Result<Option<String>, sqlx::Error> {
    let Some(user_id) = user_id else {
        return Ok(None);
    };
    sqlx::query_scalar("SELECT npub FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_optional(pool)
        .await
}

async fn publish(keys: &Keys, wrap: Event) -> Result<String, SendError> {
    let client = Client::new(keys.clone());
    for relay in relays() {
        if let Err(e) = client.add_relay(&relay).await {
            warn!(relay, error = %e, "[vd_report_outbox] could not add relay");
        }
    }
    client.connect().await;
    let result = client.send_event(wrap).await;
    client.disconnect().await.ok();
    match result {
        Ok(output) if !output.success.is_empty() => Ok(output.val.to_hex()),
        Ok(_) => Err(SendError::Retryable("no relay accepted the message".into())),
        Err(e) => Err(SendError::Retryable(format!("relay publish failed: {e}"))),
    }
}

fn configured_from(nsec: Option<&str>) -> bool {
    nsec.is_some_and(|v| !v.trim().is_empty())
}

/// Exponential backoff capped at `MAX_BACKOFF_SECS`, with up to 20% jitter so tickets failing
/// together don't retry in lockstep.
fn backoff_secs(attempts: i32) -> i64 {
    let base = 2i64
        .saturating_pow(attempts.max(0) as u32)
        .min(MAX_BACKOFF_SECS);
    let jitter = rand::thread_rng().gen_range(0..=(base / 5).max(1));
    (base + jitter).min(MAX_BACKOFF_SECS)
}

async fn set_status(
    pool: &PgPool,
    id: i64,
    status: &str,
    error_message: Option<&str>,
) -> Result<(), sqlx::Error> {
    let truncated: Option<String> = error_message.map(|m| m.chars().take(500).collect());
    sqlx::query(
        "UPDATE support_tickets SET vd_delivery_status = $1, vd_last_error = $2 WHERE id = $3",
    )
    .bind(status)
    .bind(truncated)
    .bind(id)
    .execute(pool)
    .await?;
    Ok(())
}

async fn mark_failed(
    pool: &PgPool,
    id: i64,
    error_message: &str,
    backoff_secs: i64,
) -> Result<(), sqlx::Error> {
    let truncated: String = error_message.chars().take(500).collect();
    sqlx::query(
        "UPDATE support_tickets SET
            vd_delivery_status = 'failed',
            vd_next_attempt_at = NOW() + ($1 || ' seconds')::interval,
            vd_last_error = $2
         WHERE id = $3",
    )
    .bind(backoff_secs.to_string())
    .bind(truncated)
    .bind(id)
    .execute(pool)
    .await?;
    Ok(())
}

/// Hands back the attempt the claim charged: a ticket that only waited on configuration must not
/// be abandoned early once it is fixed. Not due again until the next poll, or the worker would
/// re-claim it at once and never sleep.
async fn revert_to_pending(pool: &PgPool, id: i64, poll_ms: u64) -> Result<(), sqlx::Error> {
    let wait_secs = poll_ms.div_ceil(1000).max(1);
    sqlx::query(
        "UPDATE support_tickets SET
            vd_delivery_status = 'pending',
            vd_delivery_attempts = GREATEST(vd_delivery_attempts - 1, 0),
            vd_next_attempt_at = NOW() + ($1 || ' seconds')::interval
         WHERE id = $2",
    )
    .bind(wait_secs.to_string())
    .bind(id)
    .execute(pool)
    .await?;
    Ok(())
}

async fn audit(
    pool: &PgPool,
    row: &TicketRow,
    event_type: &str,
    severity: &str,
    message: &str,
    mut details: Value,
) {
    details["ticket_id"] = row.id.into();
    log_event(
        pool,
        LogEventParams {
            category: "ticket",
            event_type,
            severity,
            actor_user_id: None,
            actor_npub: None,
            actor_role: None,
            message,
            details: Some(details),
        },
    )
    .await;
}

/// Logged once per process when unconfigured, instead of once per sweep.
static UNCONFIGURED_LOGGED: AtomicBool = AtomicBool::new(false);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sending_needs_a_host_key() {
        assert!(configured_from(Some("nsec1abc")));
        assert!(!configured_from(Some("   ")));
        assert!(!configured_from(None));
    }

    #[test]
    fn backoff_grows_and_is_capped() {
        assert!(backoff_secs(0) <= 2);
        assert!(backoff_secs(3) >= 8 && backoff_secs(3) <= 10);
        assert!(backoff_secs(20) <= MAX_BACKOFF_SECS);
    }
}
