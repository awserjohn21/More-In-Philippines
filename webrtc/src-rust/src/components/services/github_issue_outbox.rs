//! Background worker that files a GitHub issue for every support ticket, with retry/backoff.
//! Superseded `ticket_sla_worker` when the Tech Admin ticket board (and the SLA flag it fed)
//! was removed (issue #272 / AD-100) -- GitHub is now the only place tickets are worked, so
//! filing the issue is the one thing this system still needs to do after `create_ticket`
//! inserts the row.
//!
//! `POST /api/tickets` never blocks on GitHub: it inserts with `github_delivery_status =
//! 'pending'` and returns immediately. This worker polls for rows to file, same
//! dequeue/backoff shape as `screening_processor`, just without the ML inference step.

use actix_web::web;
use rand::Rng;
use sqlx::PgPool;
use tracing::{debug, error, info, warn};

use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::github_issue::{
    create_issue, github_config_from_env, render_attached_logs, GithubConfig, IssueError,
    TicketIssueContext,
};
use crate::components::services::host_github_config_cache::HostGithubConfigCache;

const POLL_MS: u64 = 30_000;
const BATCH: i64 = 10;
const MAX_ATTEMPTS: i32 = 8;
/// Upper bound on the exponential backoff, so a long-abandoned GitHub outage doesn't push a
/// retry out days later than an operator would expect.
const MAX_BACKOFF_SECS: i64 = 3_600;
/// Small pause between issues within one batch, to stay well clear of GitHub's secondary rate
/// limits rather than firing a burst of near-simultaneous requests.
const INTER_REQUEST_PAUSE_MS: u64 = 200;

#[derive(sqlx::FromRow)]
struct TicketRow {
    id: i64,
    title: String,
    body: String,
    severity: String,
    reporter_role: String,
    log_text: Option<String>,
    diagnostic_context: Option<serde_json::Value>,
    attached_logs: Option<serde_json::Value>,
    created_at: chrono::DateTime<chrono::Utc>,
    screenshot_key: Option<String>,
    github_delivery_attempts: i32,
    target_repo: String,
}

/// Starts the GitHub issue outbox worker. Unlike before the maintainer/Host repo split, this
/// no longer self-disables when the maintainer env config (`HOST_GITHUB_TOKEN` /
/// `HOST_GITHUB_REPO_URL`) is absent -- it still needs to run to service `host`-targeted
/// tickets against the Host's own dashboard-configured repo (`host_cache`), and vice versa.
/// Each row resolves whichever config it needs at delivery time (`deliver_one`) and no-ops
/// per-row, not per-worker, when that one isn't configured yet.
pub fn start_github_issue_outbox_worker(
    pool: PgPool,
    host_cache: web::Data<HostGithubConfigCache>,
) {
    let maintainer_cfg = github_config_from_env();
    if maintainer_cfg.is_none() {
        warn!(
            "[github_outbox] HOST_GITHUB_TOKEN / HOST_GITHUB_REPO_URL not set -- maintainer-targeted \
             tickets will stay github_delivery_status='pending' until configured"
        );
    }

    // `.max(1_000)` — a zero poll would claim batches in a tight loop, hammering the database
    // and GitHub's rate limit together.
    let poll_ms = std::env::var("GITHUB_OUTBOX_POLL_MS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(POLL_MS)
        .max(1_000);
    let batch = std::env::var("GITHUB_OUTBOX_BATCH")
        .ok()
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(BATCH);
    let max_attempts = std::env::var("GITHUB_OUTBOX_MAX_ATTEMPTS")
        .ok()
        .and_then(|v| v.parse::<i32>().ok())
        .unwrap_or(MAX_ATTEMPTS);

    tokio::spawn(async move {
        worker_loop(
            pool,
            maintainer_cfg,
            host_cache,
            poll_ms,
            batch,
            max_attempts,
        )
        .await;
    });
}

async fn worker_loop(
    pool: PgPool,
    maintainer_cfg: Option<GithubConfig>,
    host_cache: web::Data<HostGithubConfigCache>,
    poll_ms: u64,
    batch: i64,
    max_attempts: i32,
) {
    info!(
        "[github_outbox] worker started (poll={}ms, batch={}, max_attempts={}, maintainer_configured={})",
        poll_ms, batch, max_attempts, maintainer_cfg.is_some()
    );

    // A prior process crashing mid-delivery would otherwise strand rows in `in_flight`
    // forever -- nothing else ever moves them back to `pending`.
    match reset_stranded_in_flight(&pool).await {
        Ok(0) => {}
        Ok(n) => {
            warn!("[github_outbox] reset {n} stranded in_flight ticket(s) to pending on startup")
        }
        Err(e) => error!("[github_outbox] failed to reset stranded in_flight rows: {e}"),
    }

    loop {
        match sweep(
            &pool,
            &maintainer_cfg,
            &host_cache,
            batch,
            max_attempts,
            poll_ms,
        )
        .await
        {
            Ok(0) => tokio::time::sleep(std::time::Duration::from_millis(poll_ms)).await,
            Ok(_) => {}
            Err(e) => {
                error!("[github_outbox] sweep failed: {e}");
                tokio::time::sleep(std::time::Duration::from_millis(poll_ms * 2)).await;
            }
        }
    }
}

async fn reset_stranded_in_flight(pool: &PgPool) -> Result<u64, sqlx::Error> {
    let result = sqlx::query!(
        "UPDATE support_tickets SET github_delivery_status = 'pending'
         WHERE github_delivery_status = 'in_flight'"
    )
    .execute(pool)
    .await?;
    Ok(result.rows_affected())
}

/// Claims up to `batch` due rows (`FOR UPDATE SKIP LOCKED`, so multiple backend replicas never
/// double-file the same ticket), files each one, and writes the outcome back. Returns the
/// number of rows claimed this cycle so the caller can poll immediately instead of sleeping
/// when there's more work queued.
async fn sweep(
    pool: &PgPool,
    maintainer_cfg: &Option<GithubConfig>,
    host_cache: &HostGithubConfigCache,
    batch: i64,
    max_attempts: i32,
    poll_ms: u64,
) -> Result<usize, sqlx::Error> {
    let rows: Vec<TicketRow> = sqlx::query_as(
        "UPDATE support_tickets SET
            github_delivery_status = 'in_flight',
            github_last_attempt_at = NOW(),
            github_delivery_attempts = github_delivery_attempts + 1
         WHERE id IN (
             SELECT id FROM support_tickets
             WHERE github_issue_url IS NULL
               AND github_delivery_status IN ('pending', 'failed')
               AND github_next_attempt_at <= NOW()
             ORDER BY github_next_attempt_at
             LIMIT $1
             FOR UPDATE SKIP LOCKED
         )
         RETURNING id, title, body, severity, reporter_role, log_text, diagnostic_context,
                   attached_logs, created_at, screenshot_key, github_delivery_attempts,
                   target_repo",
    )
    .bind(batch)
    .fetch_all(pool)
    .await?;

    if rows.is_empty() {
        return Ok(0);
    }
    let count = rows.len();

    for row in rows {
        deliver_one(pool, maintainer_cfg, host_cache, row, max_attempts, poll_ms).await;
        tokio::time::sleep(std::time::Duration::from_millis(INTER_REQUEST_PAUSE_MS)).await;
    }

    Ok(count)
}

async fn deliver_one(
    pool: &PgPool,
    maintainer_cfg: &Option<GithubConfig>,
    host_cache: &HostGithubConfigCache,
    row: TicketRow,
    max_attempts: i32,
    poll_ms: u64,
) {
    let cfg = match row.target_repo.as_str() {
        "host" => host_cache.current(),
        _ => maintainer_cfg.clone(),
    };

    let Some(cfg) = cfg else {
        // Not a delivery failure -- the destination simply isn't configured yet (the Host
        // hasn't set their repo, or the maintainer env vars are unset). Revert the claim
        // (`sweep` already flipped this row to `in_flight` and charged an attempt) back to
        // `pending`, giving the attempt back -- retrying can't fix this on its own, and burning
        // attempts would eventually abandon a ticket that just needs its repo configured -- and
        // not due again until the next poll, or the next sweep would re-claim it at once.
        if let Err(e) = revert_to_pending_unconfigured(pool, row.id, poll_ms).await {
            error!(error = ?e, ticket_id = row.id, "[github_outbox] failed to revert unconfigured-target row to pending");
        }
        // debug, not warn: this runs for every stuck ticket on every sweep. The once-only warns
        // (maintainer at startup, Host on change in host_github_config_cache) carry the signal.
        debug!(
            ticket_id = row.id,
            target_repo = row.target_repo.as_str(),
            "[github_outbox] target repo not configured yet -- leaving ticket pending"
        );
        return;
    };

    let (log_mode, client_logs, server_logs) = render_attached_logs(row.attached_logs.as_ref());

    let ctx = TicketIssueContext {
        ticket_id: row.id,
        title: &row.title,
        body: &row.body,
        severity: &row.severity,
        reporter_role: &row.reporter_role,
        target_repo: &row.target_repo,
        created_at: row.created_at,
        log_text: row.log_text.as_deref(),
        log_mode: log_mode.as_deref(),
        client_logs: &client_logs,
        server_logs: &server_logs,
        diagnostic_context: row.diagnostic_context.as_ref(),
        has_screenshot: row.screenshot_key.is_some(),
    };

    match create_issue(&cfg, &ctx).await {
        Ok(issue) => {
            if let Err(e) = mark_delivered(pool, row.id, &issue.html_url, issue.number).await {
                error!(error = ?e, ticket_id = row.id, "[github_outbox] failed to record delivered issue");
                return;
            }
            log_event(
                pool,
                LogEventParams {
                    category: "ticket",
                    event_type: "ticket.github_issue_created",
                    severity: "info",
                    actor_user_id: None,
                    actor_npub: None,
                    actor_role: None,
                    message: "Ticket filed as a GitHub issue",
                    details: Some(serde_json::json!({
                        "ticket_id": row.id,
                        "issue_url": issue.html_url,
                        "target_repo": row.target_repo,
                    })),
                },
            )
            .await;
        }
        Err(err) => {
            let (message, permanent) = match err {
                IssueError::Retryable(m) => (m, false),
                IssueError::Permanent(m) => (m, true),
            };
            let attempts = row.github_delivery_attempts;
            let abandon = permanent || attempts >= max_attempts;

            if abandon {
                if let Err(e) = mark_abandoned(pool, row.id, &message).await {
                    error!(error = ?e, ticket_id = row.id, "[github_outbox] failed to record abandoned delivery");
                    return;
                }
                warn!(
                    ticket_id = row.id,
                    attempts, permanent, "[github_outbox] giving up on filing this ticket"
                );
                log_event(
                    pool,
                    LogEventParams {
                        category: "ticket",
                        event_type: "ticket.github_delivery_abandoned",
                        severity: "warning",
                        actor_user_id: None,
                        actor_npub: None,
                        actor_role: None,
                        message: "Gave up filing a GitHub issue for this ticket",
                        details: Some(serde_json::json!({
                            "ticket_id": row.id,
                            "attempts": attempts,
                            "reason": message,
                            "target_repo": row.target_repo,
                        })),
                    },
                )
                .await;
            } else {
                let backoff = backoff_secs(attempts);
                if let Err(e) = mark_failed(pool, row.id, &message, backoff).await {
                    error!(error = ?e, ticket_id = row.id, "[github_outbox] failed to record failed delivery attempt");
                }
                warn!(
                    ticket_id = row.id,
                    attempts, backoff, "[github_outbox] delivery failed, will retry"
                );
            }
        }
    }
}

/// Exponential backoff capped at `MAX_BACKOFF_SECS`, with up to 20% jitter so many tickets
/// failing at once don't all retry in lockstep.
fn backoff_secs(attempts: i32) -> i64 {
    let base = 2i64
        .saturating_pow(attempts.max(0) as u32)
        .min(MAX_BACKOFF_SECS);
    let jitter = rand::thread_rng().gen_range(0..=(base / 5).max(1));
    (base + jitter).min(MAX_BACKOFF_SECS)
}

async fn mark_delivered(
    pool: &PgPool,
    ticket_id: i64,
    issue_url: &str,
    issue_number: i64,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        "UPDATE support_tickets SET
            github_issue_url = $1, github_issue_number = $2,
            github_delivery_status = 'delivered', github_last_error = NULL
         WHERE id = $3",
        issue_url,
        issue_number as i32,
        ticket_id
    )
    .execute(pool)
    .await?;
    Ok(())
}

async fn mark_failed(
    pool: &PgPool,
    ticket_id: i64,
    error_message: &str,
    backoff_secs: i64,
) -> Result<(), sqlx::Error> {
    let truncated: String = error_message.chars().take(500).collect();
    sqlx::query!(
        "UPDATE support_tickets SET
            github_delivery_status = 'failed',
            github_next_attempt_at = NOW() + ($1 || ' seconds')::interval,
            github_last_error = $2
         WHERE id = $3",
        backoff_secs.to_string(),
        truncated,
        ticket_id
    )
    .execute(pool)
    .await?;
    Ok(())
}

/// Reverts a claimed row's `github_delivery_status` back to `pending` when its target repo
/// isn't configured yet. Deliberately distinct from `mark_failed` -- no `github_last_error`
/// write, and it hands back the attempt `sweep` charged when it claimed the row. An unconfigured
/// repo isn't a delivery failure; it just isn't ready yet, and the row will be picked up again
/// on a later sweep once the Host (or maintainer env) config lands. Does NOT reuse
/// `github_delivery_status = 'skipped'` -- that value already means something else (migration
/// 045's "pre-existing, historical, never file" marker).
///
/// Not due again until the next poll: put back as immediately due, the next sweep re-claimed it
/// at once and the worker never slept -- a hot loop for as long as the repo stayed unconfigured.
async fn revert_to_pending_unconfigured(
    pool: &PgPool,
    ticket_id: i64,
    poll_ms: u64,
) -> Result<(), sqlx::Error> {
    let wait_secs = poll_ms.div_ceil(1000).max(1);
    sqlx::query!(
        "UPDATE support_tickets SET
            github_delivery_status = 'pending',
            github_delivery_attempts = GREATEST(github_delivery_attempts - 1, 0),
            github_next_attempt_at = NOW() + ($1 || ' seconds')::interval
         WHERE id = $2",
        wait_secs.to_string(),
        ticket_id
    )
    .execute(pool)
    .await?;
    Ok(())
}

async fn mark_abandoned(
    pool: &PgPool,
    ticket_id: i64,
    error_message: &str,
) -> Result<(), sqlx::Error> {
    let truncated: String = error_message.chars().take(500).collect();
    sqlx::query!(
        "UPDATE support_tickets SET github_delivery_status = 'abandoned', github_last_error = $1
         WHERE id = $2",
        truncated,
        ticket_id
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
