//! Flags urgent, unresolved support tickets that have sat past `SLA_URGENT_AGE_SECS` as
//! `needs_attention = true`. Visual-only for V0 — no automatic escalation or notification.
//! Unlike the screening/affidavit ML workers, this is a single batched `UPDATE`, not a
//! per-row dequeue/inference loop, so it needs no concurrency control.

use sqlx::PgPool;
use tracing::{error, info};

use crate::components::services::audit_log::{log_event, LogEventParams};

const POLL_MS: u64 = 60_000;
const URGENT_AGE_SECS: i64 = 14_400; // 4h placeholder default — tune with the team.

/// Starts the SLA-flagging background worker.
pub fn start_sla_worker(pool: PgPool) {
    let poll_ms = std::env::var("SLA_WORKER_POLL_MS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(POLL_MS);
    let urgent_age_secs = std::env::var("SLA_URGENT_AGE_SECS")
        .ok()
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(URGENT_AGE_SECS);

    tokio::spawn(async move {
        worker_loop(pool, poll_ms, urgent_age_secs).await;
    });
}

async fn worker_loop(pool: PgPool, poll_ms: u64, urgent_age_secs: i64) {
    info!(
        "[ticket_sla] worker started (poll={}ms, urgent_age={}s)",
        poll_ms, urgent_age_secs
    );
    loop {
        if let Err(e) = flag_overdue_tickets(&pool, urgent_age_secs).await {
            error!("[ticket_sla] sweep failed: {e}");
        }
        tokio::time::sleep(std::time::Duration::from_millis(poll_ms)).await;
    }
}

async fn flag_overdue_tickets(pool: &PgPool, urgent_age_secs: i64) -> Result<(), sqlx::Error> {
    // `AND needs_attention = false` is what makes each poll idempotent — already-flagged
    // rows are excluded from the next scan, so the worker never re-touches rows it flagged.
    let result = sqlx::query!(
        "UPDATE support_tickets
         SET needs_attention = true
         WHERE is_urgent = true
           AND status NOT IN ('resolved', 'escalated')
           AND needs_attention = false
           AND created_at < NOW() - ($1 || ' seconds')::interval",
        urgent_age_secs.to_string()
    )
    .execute(pool)
    .await?;

    if result.rows_affected() > 0 {
        info!(
            "[ticket_sla] flagged {} ticket(s) as needs_attention",
            result.rows_affected()
        );
        // One aggregate row per poll cycle with a count, not one row per ticket.
        log_event(
            pool,
            LogEventParams {
                category: "sla",
                event_type: "sla.ticket_flagged",
                severity: "warning",
                actor_user_id: None,
                actor_npub: None,
                actor_role: None,
                message: "SLA sweep flagged overdue tickets",
                details: Some(serde_json::json!({ "count": result.rows_affected() })),
            },
        )
        .await;
    }

    Ok(())
}
