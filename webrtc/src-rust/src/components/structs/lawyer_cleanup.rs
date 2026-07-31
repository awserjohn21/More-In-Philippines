use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

/// Query params for GET /api/superadmin/lawyer_cleanup.
#[derive(Debug, Deserialize)]
pub struct InactiveLawyerQuery {
    /// Inactivity window in days. Absent -> the INACTIVE_LAWYER_CLEANUP_DAYS default.
    /// Server-clamped to >= MIN_INACTIVE_DAYS; a client can never widen eligibility.
    pub days: Option<i64>,
}

/// Body for POST /api/superadmin/lawyer_cleanup/bulk_delete.
#[derive(Debug, Deserialize)]
pub struct BulkDeleteLawyersRequest {
    pub npubs: Vec<String>,
    pub days: Option<i64>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct InactiveLawyerItem {
    pub user_id: i32,
    pub npub: String,
    pub approval_status: String,
    pub full_name: Option<String>,
    pub created_at: DateTime<Utc>,
    pub last_login_at: Option<DateTime<Utc>>,
    pub last_activity_at: DateTime<Utc>,
    pub inactive_days: Option<i64>, // Note: EXTRACT(DAY) can technically return nullable in SQLx
}