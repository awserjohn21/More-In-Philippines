//! Badge request/review lifecycle for lawyers who predate account-badge issuance,
//! layered entirely on the existing `account_badges` and `audit_logs` tables --
//! deliberately no dedicated table, no new columns, no migration.
//!
//! Three `audit_logs` event types (`category = "badge"`, which the DB CHECK
//! already permits since migration 040; `event_type` itself has no CHECK
//! constraint) drive the lifecycle:
//! - `badge.requested` -- lawyer self-requested (actor = the lawyer)
//! - `badge.request_approved` -- admin approved (actor = the admin); transient,
//!   since an active `account_badges` row exists moments later and supersedes it
//! - `badge.request_rejected` -- admin rejected (actor = the admin);
//!   `details.feedback` carries the reviewer's note
//!
//! Every event stores the LAWYER's npub in `details->>'lawyer_npub'` regardless
//! of who the actor is, so "what's the latest state for this lawyer" is one
//! consistent key across all three event types.

use serde_json::json;
use sqlx::PgPool;

use super::audit_log::{log_event, LogEventParams};
use super::badge_issuance::attempt_account_badge;

pub const EVENT_REQUESTED: &str = "badge.requested";
pub const EVENT_APPROVED: &str = "badge.request_approved";
pub const EVENT_REJECTED: &str = "badge.request_rejected";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RequestStatus {
    NotRequested,
    Pending,
    Rejected { feedback: Option<String> },
}

impl RequestStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            RequestStatus::NotRequested => "not_requested",
            RequestStatus::Pending => "pending",
            RequestStatus::Rejected { .. } => "rejected",
        }
    }
}

/// The latest badge-request lifecycle state for `npub`, derived from `audit_logs`.
///
/// Does NOT check `account_badges` -- callers that care whether the lawyer is
/// already badged should check `has_active_badge` first (an active badge makes
/// any request state moot).
pub async fn latest_request_status(
    pool: &PgPool,
    npub: &str,
) -> Result<RequestStatus, sqlx::Error> {
    let row = sqlx::query_as::<_, (String, Option<String>)>(
        r#"
        SELECT event_type, details ->> 'feedback' AS feedback
        FROM audit_logs
        WHERE category = 'badge'
          AND event_type IN ($1, $2, $3)
          AND details ->> 'lawyer_npub' = $4
        ORDER BY occurred_at DESC
        LIMIT 1
        "#,
    )
    .bind(EVENT_REQUESTED)
    .bind(EVENT_APPROVED)
    .bind(EVENT_REJECTED)
    .bind(npub)
    .fetch_optional(pool)
    .await?;

    Ok(match row {
        Some((event_type, _)) if event_type == EVENT_REQUESTED => RequestStatus::Pending,
        Some((event_type, feedback)) if event_type == EVENT_REJECTED => {
            RequestStatus::Rejected { feedback }
        }
        _ => RequestStatus::NotRequested,
    })
}

/// Record a lawyer's self-service badge request. Best-effort, matching every
/// other write in this audit-log-backed lifecycle -- callers must already have
/// verified eligibility (`has_active_badge` false, latest status not `Pending`).
pub async fn log_requested(pool: &PgPool, lawyer_user_id: i32, lawyer_npub: &str) {
    log_event(
        pool,
        LogEventParams {
            category: "badge",
            event_type: EVENT_REQUESTED,
            severity: "info",
            actor_user_id: Some(lawyer_user_id),
            actor_npub: Some(lawyer_npub),
            actor_role: Some("lawyer"),
            message: "Lawyer requested a verification badge",
            details: Some(json!({ "lawyer_npub": lawyer_npub })),
        },
    )
    .await;
}

/// Approve a pending badge request: issues the platform badge via the exact same
/// chokepoint `approve_lawyer` uses (the new row's `nostr_delivery_status`
/// defaults to `pending`, so `services::nostr_badge_outbox` publishes it to
/// Nostr with retry/backoff), then logs admin attribution separately from the
/// lawyer-attributed `badge.issued` event `attempt_account_badge` already
/// writes internally.
pub async fn approve(pool: &PgPool, admin_user_id: i32, admin_npub: &str, lawyer_npub: &str) {
    attempt_account_badge(pool, lawyer_npub, "lawyer").await;

    log_event(
        pool,
        LogEventParams {
            category: "badge",
            event_type: EVENT_APPROVED,
            severity: "info",
            actor_user_id: Some(admin_user_id),
            actor_npub: Some(admin_npub),
            actor_role: None,
            message: "Badge request approved",
            details: Some(json!({ "lawyer_npub": lawyer_npub })),
        },
    )
    .await;
}

/// Reject a pending badge request with reviewer feedback.
pub async fn reject(
    pool: &PgPool,
    admin_user_id: i32,
    admin_npub: &str,
    lawyer_npub: &str,
    feedback: &str,
) {
    log_event(
        pool,
        LogEventParams {
            category: "badge",
            event_type: EVENT_REJECTED,
            severity: "info",
            actor_user_id: Some(admin_user_id),
            actor_npub: Some(admin_npub),
            actor_role: None,
            message: "Badge request rejected",
            details: Some(json!({ "lawyer_npub": lawyer_npub, "feedback": feedback })),
        },
    )
    .await;
}
