//! Background worker that publishes the kind-30777 lawyer badge to Nostr relays, with
//! retry/backoff. Same dequeue/backoff shape as `github_issue_outbox` (poll, claim a batch with
//! `FOR UPDATE SKIP LOCKED`, exponential backoff, abandon after `max_attempts`), applied to
//! `account_badges.nostr_delivery_status` (migration 069) instead of `support_tickets`.
//!
//! `attempt_account_badge` (`badge_issuance.rs`) never blocks on Nostr: it inserts the platform
//! badge row with `nostr_delivery_status = 'pending'` and returns immediately. This worker is
//! now the *only* caller of `nostr_badge::try_publish_badge` — `approve_lawyer` and
//! `badge_request::approve` no longer publish inline, so a misconfigured Host key/relay set or a
//! transient relay failure at approval time no longer permanently loses the publish.

use rand::Rng;
use sqlx::PgPool;
use tracing::{error, info, warn};

use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::nostr_badge::{
    record_publish_success, try_publish_badge, BadgeError,
};

const POLL_MS: u64 = 30_000;
const BATCH: i64 = 10;
const MAX_ATTEMPTS: i32 = 8;
/// Upper bound on the exponential backoff, so a long relay/config outage doesn't push a retry
/// out days later than an operator would expect.
const MAX_BACKOFF_SECS: i64 = 3_600;
/// Small pause between publishes within one batch, to avoid firing a burst of near-simultaneous
/// relay connections.
const INTER_REQUEST_PAUSE_MS: u64 = 200;

#[derive(sqlx::FromRow)]
struct BadgeRow {
    id: i64,
    npub: String,
    nostr_delivery_attempts: i32,
}

/// Starts the Nostr badge outbox worker. Runs unconditionally — like the GitHub outbox, it
/// resolves whether it's configured (`HOST_OPERATOR_NSEC`/`HOST_BADGE_RELAYS`) per attempt via
/// `try_publish_badge`, and self-throttles to `pending` (no wasted attempts) when it isn't.
pub fn start_nostr_badge_outbox_worker(pool: PgPool) {
    let poll_ms = std::env::var("NOSTR_BADGE_OUTBOX_POLL_MS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(POLL_MS);
    let batch = std::env::var("NOSTR_BADGE_OUTBOX_BATCH")
        .ok()
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(BATCH);
    let max_attempts = std::env::var("NOSTR_BADGE_OUTBOX_MAX_ATTEMPTS")
        .ok()
        .and_then(|v| v.parse::<i32>().ok())
        .unwrap_or(MAX_ATTEMPTS);

    tokio::spawn(async move {
        worker_loop(pool, poll_ms, batch, max_attempts).await;
    });
}

async fn worker_loop(pool: PgPool, poll_ms: u64, batch: i64, max_attempts: i32) {
    info!(
        "[nostr_badge_outbox] worker started (poll={}ms, batch={}, max_attempts={})",
        poll_ms, batch, max_attempts
    );

    // A prior process crashing mid-delivery would otherwise strand rows in `in_flight` forever.
    match reset_stranded_in_flight(&pool).await {
        Ok(0) => {}
        Ok(n) => warn!(
            "[nostr_badge_outbox] reset {n} stranded in_flight badge(s) to pending on startup"
        ),
        Err(e) => error!("[nostr_badge_outbox] failed to reset stranded in_flight rows: {e}"),
    }

    loop {
        match sweep(&pool, batch, max_attempts).await {
            Ok(0) => tokio::time::sleep(std::time::Duration::from_millis(poll_ms)).await,
            Ok(_) => {}
            Err(e) => {
                error!("[nostr_badge_outbox] sweep failed: {e}");
                tokio::time::sleep(std::time::Duration::from_millis(poll_ms * 2)).await;
            }
        }
    }
}

async fn reset_stranded_in_flight(pool: &PgPool) -> Result<u64, sqlx::Error> {
    let result = sqlx::query!(
        "UPDATE account_badges SET nostr_delivery_status = 'pending'
         WHERE nostr_delivery_status = 'in_flight'"
    )
    .execute(pool)
    .await?;
    Ok(result.rows_affected())
}

/// Claims up to `batch` due rows, publishes each one, and writes the outcome back. Returns the
/// number of rows claimed this cycle so the caller can poll immediately instead of sleeping when
/// there's more work queued.
async fn sweep(pool: &PgPool, batch: i64, max_attempts: i32) -> Result<usize, sqlx::Error> {
    let rows: Vec<BadgeRow> = sqlx::query_as(
        "UPDATE account_badges SET
            nostr_delivery_status = 'in_flight',
            nostr_last_attempt_at = NOW(),
            nostr_delivery_attempts = nostr_delivery_attempts + 1
         WHERE id IN (
             SELECT id FROM account_badges
             WHERE badge_type = 'lawyer'
               AND revoked_at IS NULL
               AND nostr_delivery_status IN ('pending', 'failed')
               AND nostr_next_attempt_at <= NOW()
             ORDER BY nostr_next_attempt_at
             LIMIT $1
             FOR UPDATE SKIP LOCKED
         )
         RETURNING id, npub, nostr_delivery_attempts",
    )
    .bind(batch)
    .fetch_all(pool)
    .await?;

    if rows.is_empty() {
        return Ok(0);
    }
    let count = rows.len();

    for row in rows {
        deliver_one(pool, row, max_attempts).await;
        tokio::time::sleep(std::time::Duration::from_millis(INTER_REQUEST_PAUSE_MS)).await;
    }

    Ok(count)
}

async fn deliver_one(pool: &PgPool, row: BadgeRow, max_attempts: i32) {
    match try_publish_badge(pool, &row.npub, "active").await {
        Ok(published) => {
            let event_id = published.event_id.clone();
            if let Err(e) = record_publish_success(pool, &row.npub, &published).await {
                error!(error = ?e, badge_id = row.id, "[nostr_badge_outbox] failed to record delivered badge");
                return;
            }
            log_event(
                pool,
                LogEventParams {
                    category: "badge",
                    event_type: "badge.nostr_delivered",
                    severity: "info",
                    actor_user_id: None,
                    actor_npub: Some(&row.npub),
                    actor_role: Some("lawyer"),
                    message: "Lawyer badge published to Nostr",
                    details: Some(serde_json::json!({
                        "badge_id": row.id,
                        "event_id": event_id,
                    })),
                },
            )
            .await;
        }
        Err(BadgeError::Unconfigured) => {
            // Not a delivery failure — the Host key/relays simply aren't configured yet.
            // Revert the claim back to `pending` without touching attempts/backoff, same as
            // github_issue_outbox's unconfigured-target handling.
            if let Err(e) = revert_to_pending_unconfigured(pool, row.id).await {
                error!(error = ?e, badge_id = row.id, "[nostr_badge_outbox] failed to revert unconfigured row to pending");
            }
        }
        Err(err) => {
            let (message, permanent) = match err {
                BadgeError::Permanent(m) => (m, true),
                BadgeError::Retryable(m) => (m, false),
                BadgeError::Unconfigured => unreachable!("handled above"),
            };
            let attempts = row.nostr_delivery_attempts;
            let abandon = permanent || attempts >= max_attempts;

            if abandon {
                if let Err(e) = mark_abandoned(pool, row.id, &message).await {
                    error!(error = ?e, badge_id = row.id, "[nostr_badge_outbox] failed to record abandoned delivery");
                    return;
                }
                warn!(
                    badge_id = row.id,
                    npub = row.npub,
                    attempts,
                    permanent,
                    "[nostr_badge_outbox] giving up on publishing this badge"
                );
                log_event(
                    pool,
                    LogEventParams {
                        category: "badge",
                        event_type: "badge.nostr_delivery_abandoned",
                        severity: "warning",
                        actor_user_id: None,
                        actor_npub: Some(&row.npub),
                        actor_role: Some("lawyer"),
                        message: "Gave up publishing a lawyer badge to Nostr",
                        details: Some(serde_json::json!({
                            "badge_id": row.id,
                            "attempts": attempts,
                            "reason": message,
                        })),
                    },
                )
                .await;
            } else {
                let backoff = backoff_secs(attempts);
                if let Err(e) = mark_failed(pool, row.id, &message, backoff).await {
                    error!(error = ?e, badge_id = row.id, "[nostr_badge_outbox] failed to record failed delivery attempt");
                }
                warn!(
                    badge_id = row.id,
                    npub = row.npub,
                    attempts,
                    backoff,
                    "[nostr_badge_outbox] delivery failed, will retry"
                );
            }
        }
    }
}

/// Exponential backoff capped at `MAX_BACKOFF_SECS`, with up to 20% jitter so many badges
/// failing at once don't all retry in lockstep.
fn backoff_secs(attempts: i32) -> i64 {
    let base = 2i64
        .saturating_pow(attempts.max(0) as u32)
        .min(MAX_BACKOFF_SECS);
    let jitter = rand::thread_rng().gen_range(0..=(base / 5).max(1));
    (base + jitter).min(MAX_BACKOFF_SECS)
}

async fn mark_failed(
    pool: &PgPool,
    badge_id: i64,
    error_message: &str,
    backoff_secs: i64,
) -> Result<(), sqlx::Error> {
    let truncated: String = error_message.chars().take(500).collect();
    sqlx::query!(
        "UPDATE account_badges SET
            nostr_delivery_status = 'failed',
            nostr_next_attempt_at = NOW() + ($1 || ' seconds')::interval,
            nostr_last_error = $2
         WHERE id = $3",
        backoff_secs.to_string(),
        truncated,
        badge_id
    )
    .execute(pool)
    .await?;
    Ok(())
}

/// Reverts a claimed row's `nostr_delivery_status` back to `pending` when the Host key/relays
/// aren't configured yet. Deliberately distinct from `mark_failed` — no attempts increment, no
/// backoff timer, no `nostr_last_error` write.
async fn revert_to_pending_unconfigured(pool: &PgPool, badge_id: i64) -> Result<(), sqlx::Error> {
    sqlx::query!(
        "UPDATE account_badges SET nostr_delivery_status = 'pending' WHERE id = $1",
        badge_id
    )
    .execute(pool)
    .await?;
    Ok(())
}

async fn mark_abandoned(
    pool: &PgPool,
    badge_id: i64,
    error_message: &str,
) -> Result<(), sqlx::Error> {
    let truncated: String = error_message.chars().take(500).collect();
    sqlx::query!(
        "UPDATE account_badges SET nostr_delivery_status = 'abandoned', nostr_last_error = $1
         WHERE id = $2",
        truncated,
        badge_id
    )
    .execute(pool)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backoff_grows_and_is_capped() {
        assert!(backoff_secs(0) <= 2);
        assert!(backoff_secs(3) >= 8 && backoff_secs(3) <= 10);
        assert!(backoff_secs(20) <= MAX_BACKOFF_SECS);
    }
}
