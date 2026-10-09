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
//! Revocation (`lawyer_revocation`) sets `revoked_at` and re-queues the row; the worker then
//! publishes `status: revoked` for it.

use std::sync::atomic::{AtomicBool, Ordering};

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
    revoked: bool,
    /// Set when the row was retired by a key re-link: `npub` is then the old key.
    retired: bool,
    retired_reviewed_hash: Option<String>,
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
        match sweep(&pool, batch, max_attempts, poll_ms).await {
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
async fn sweep(
    pool: &PgPool,
    batch: i64,
    max_attempts: i32,
    poll_ms: u64,
) -> Result<usize, sqlx::Error> {
    // Nothing to sign with or publish to: leave every pending badge untouched (no claim, no
    // writes, no per-row warning) until the Host is configured. Without this the sweep claimed
    // the batch, found it unconfigured, put it back as immediately due, and -- having "done"
    // a batch -- looped again without sleeping: a warning every ~200ms and constant writes.
    if !badge_publishing_configured() {
        if !UNCONFIGURED_LOGGED.swap(true, Ordering::Relaxed) {
            info!("[nostr_badge_outbox] badge publishing not configured -- pending badges wait until HOST_OPERATOR_NSEC and HOST_BADGE_RELAYS are set");
        }
        return Ok(0);
    }

    let rows: Vec<BadgeRow> = sqlx::query_as(
        "UPDATE account_badges SET
            nostr_delivery_status = 'in_flight',
            nostr_last_attempt_at = NOW(),
            nostr_delivery_attempts = nostr_delivery_attempts + 1
         WHERE id IN (
             SELECT b.id FROM account_badges b
             WHERE b.badge_type = 'lawyer'
               AND b.nostr_delivery_status IN ('pending', 'failed')
               AND b.nostr_next_attempt_at <= NOW()
               AND (b.revoked_at IS NULL
                    -- a revoked row is published only while it is the npub's newest lawyer row
                    OR NOT EXISTS (
                        SELECT 1 FROM account_badges n
                        WHERE COALESCE(n.retired_npub, n.npub) = COALESCE(b.retired_npub, b.npub)
                          AND n.badge_type = 'lawyer'
                          AND (n.revoked_at IS NULL OR n.id > b.id)))
             ORDER BY b.nostr_next_attempt_at
             LIMIT $1
             FOR UPDATE OF b SKIP LOCKED
         )
         RETURNING id, COALESCE(retired_npub, npub) AS npub, nostr_delivery_attempts,
                   (revoked_at IS NOT NULL) AS revoked, (retired_npub IS NOT NULL) AS retired,
                   retired_reviewed_hash",
    )
    .bind(batch)
    .fetch_all(pool)
    .await?;

    if rows.is_empty() {
        return Ok(0);
    }
    let count = rows.len();

    for row in rows {
        deliver_one(pool, row, max_attempts, poll_ms).await;
        tokio::time::sleep(std::time::Duration::from_millis(INTER_REQUEST_PAUSE_MS)).await;
    }

    Ok(count)
}

async fn deliver_one(pool: &PgPool, row: BadgeRow, max_attempts: i32, poll_ms: u64) {
    let status = if row.revoked { "revoked" } else { "active" };
    let reviewed_override = row.retired.then(|| row.retired_reviewed_hash.clone());
    match try_publish_badge(pool, &row.npub, status, reviewed_override).await {
        Ok(published) => {
            let event_id = published.event_id.clone();
            if let Err(e) = record_publish_success(pool, row.id, &published).await {
                error!(error = ?e, badge_id = row.id, "[nostr_badge_outbox] failed to record delivered badge");
                return;
            }
            log_event(
                pool,
                LogEventParams {
                    category: "badge",
                    event_type: if row.revoked {
                        "badge.nostr_revoked_delivered"
                    } else {
                        "badge.nostr_delivered"
                    },
                    severity: "info",
                    actor_user_id: None,
                    actor_npub: Some(&row.npub),
                    actor_role: Some("lawyer"),
                    message: if row.revoked {
                        "Lawyer badge revocation published to Nostr"
                    } else {
                        "Lawyer badge published to Nostr"
                    },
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
            if let Err(e) = revert_to_pending_unconfigured(pool, row.id, poll_ms).await {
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
/// aren't usable (e.g. set but not a valid key -- the fully-unset case never claims rows, see
/// `sweep`). Deliberately distinct from `mark_failed`: no `nostr_last_error` write, and it hands
/// back the attempt `sweep` charged when it claimed the row, so a badge that only ever waited on
/// configuration isn't abandoned early once it's fixed.
///
/// Not due again until the next poll: put back as immediately due, the next sweep re-claimed it
/// at once, and the worker never slept -- a hot loop for as long as the Host stayed unconfigured.
async fn revert_to_pending_unconfigured(
    pool: &PgPool,
    badge_id: i64,
    poll_ms: u64,
) -> Result<(), sqlx::Error> {
    let wait_secs = poll_ms.div_ceil(1000).max(1);
    sqlx::query!(
        "UPDATE account_badges SET
            nostr_delivery_status = 'pending',
            nostr_delivery_attempts = GREATEST(nostr_delivery_attempts - 1, 0),
            nostr_next_attempt_at = NOW() + ($1 || ' seconds')::interval
         WHERE id = $2",
        wait_secs.to_string(),
        badge_id
    )
    .execute(pool)
    .await?;
    Ok(())
}

/// Logged once per process when publishing is unconfigured, instead of once per badge per sweep.
static UNCONFIGURED_LOGGED: AtomicBool = AtomicBool::new(false);

/// Whether there's a Host key and at least one relay to publish badges with. Reads the env only
/// -- `nostr_keys::host_operator_keys()` warns on every call when the key is unset, which is
/// right for a real publish attempt but would make this check itself spam the log.
fn badge_publishing_configured() -> bool {
    badge_publishing_configured_from(
        std::env::var("HOST_OPERATOR_NSEC").ok().as_deref(),
        std::env::var("HOST_BADGE_RELAYS").ok().as_deref(),
    )
}

fn badge_publishing_configured_from(nsec: Option<&str>, relays: Option<&str>) -> bool {
    let has_key = nsec.is_some_and(|v| !v.trim().is_empty());
    let has_relay = relays.is_some_and(|v| v.split(',').any(|r| !r.trim().is_empty()));
    has_key && has_relay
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

    #[test]
    fn badge_publishing_needs_both_a_key_and_a_relay() {
        use super::badge_publishing_configured_from as configured;
        assert!(configured(Some("nsec1abc"), Some("wss://relay.one")));
        assert!(configured(Some("nsec1abc"), Some(" , wss://relay.one ,")));
        assert!(!configured(None, Some("wss://relay.one")));
        assert!(!configured(Some("   "), Some("wss://relay.one")));
        assert!(!configured(Some("nsec1abc"), None));
        assert!(!configured(Some("nsec1abc"), Some(" , ,")));
        assert!(!configured(None, None));
    }

    use super::*;

    #[test]
    fn backoff_grows_and_is_capped() {
        assert!(backoff_secs(0) <= 2);
        assert!(backoff_secs(3) >= 8 && backoff_secs(3) <= 10);
        assert!(backoff_secs(20) <= MAX_BACKOFF_SECS);
    }
}
