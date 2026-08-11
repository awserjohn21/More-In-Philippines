//! Structured security/operational event log. Fire-and-forget: `log_event` swallows its own
//! errors (never propagates) so audit logging can never break the request it's attached to.
//!
//! Redaction by convention, matching the rest of the codebase: `details` carries only ids,
//! roles, counts, and non-secret context. NEVER put the nsec, session/JWT tokens, refresh
//! tokens, raw invite tokens/hashes, or full document bodies in `details` or `message` --
//! `audit_logs` is readable by tech_admin/super_admin via `GET /api/audit_logs`.

use serde_json::Value;
use sqlx::PgPool;
use tracing::error;

/// Parameters for one audit log entry.
pub struct LogEventParams<'a> {
    pub category: &'a str,
    pub event_type: &'a str,
    pub severity: &'a str,
    pub actor_user_id: Option<i32>,
    pub actor_npub: Option<&'a str>,
    pub actor_role: Option<&'a str>,
    pub message: &'a str,
    pub details: Option<Value>,
}

/// Fire-and-forget audit log write. Failures are logged via `tracing::error!` and otherwise
/// ignored -- callers never need to handle a `Result`.
pub async fn log_event(pool: &PgPool, params: LogEventParams<'_>) {
    let result = sqlx::query(
        "INSERT INTO audit_logs
            (category, event_type, severity, actor_user_id, actor_npub, actor_role, message, details)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
    )
    .bind(params.category)
    .bind(params.event_type)
    .bind(params.severity)
    .bind(params.actor_user_id)
    .bind(params.actor_npub)
    .bind(params.actor_role)
    .bind(params.message)
    .bind(&params.details)
    .execute(pool)
    .await;

    if let Err(e) = result {
        error!(error = ?e, event_type = params.event_type, "[AUDIT] failed to write audit log entry");
    }
}
