use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

/// One row as returned by `GET /api/audit_logs`.
#[derive(Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct AuditLogItem {
    pub id: i64,
    pub occurred_at: DateTime<Utc>,
    pub category: String,
    pub event_type: String,
    pub severity: String,
    pub actor_user_id: Option<i32>,
    pub actor_npub: Option<String>,
    pub actor_role: Option<String>,
    pub message: String,
    pub details: Option<serde_json::Value>,
}

/// How many entries each category and each severity holds under the other filters, for the
/// Server Logs pills and severity menu.
#[derive(Debug, Serialize)]
pub struct AuditLogCounts {
    pub category: std::collections::BTreeMap<String, i64>,
    pub severity: std::collections::BTreeMap<String, i64>,
}

/// `GET /api/audit_logs` response: one page, plus how many entries match the filters in all,
/// so the Server Logs pager can number its pages, and the counts behind each filter.
#[derive(Debug, Serialize)]
pub struct AuditLogPage {
    pub items: Vec<AuditLogItem>,
    pub total: i64,
    pub counts: AuditLogCounts,
}
