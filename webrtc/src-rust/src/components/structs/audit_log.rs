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
