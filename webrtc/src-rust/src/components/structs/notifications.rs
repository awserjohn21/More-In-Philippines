use chrono::{DateTime, Utc};
use serde::Serialize;

/// One row as returned by `GET /api/notifications`, self-scoped to the caller.
#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct NotificationItem {
    pub id: i64,
    pub notif_type: String,
    pub title: String,
    pub body: Option<String>,
    pub reference_id: Option<i64>,
    pub created_at: DateTime<Utc>,
    pub read_at: Option<DateTime<Utc>>,
}
