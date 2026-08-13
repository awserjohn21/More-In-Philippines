//! DTOs for the role-agnostic account-administration surface (`api::account_admin`) —
//! deactivate/reactivate/delete for any approved admin persona. Paralegal is the only such
//! persona left since the Tech Admin role was removed (issue #272 / AD-100).

use chrono::{DateTime, Utc};
use serde::Serialize;

/// One row in the Paralegal roster.
#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct AccountRosterItem {
    pub user_id: i32,
    pub npub: String,
    /// Always `"paralegal"` -- kept as a field (rather than dropped) so the frontend's
    /// `AccountRosterPanel` needs no shape change if a second invite-created persona is ever
    /// added back.
    pub persona: String,
    pub deactivated_at: Option<DateTime<Utc>>,
    pub full_name: Option<String>,
    pub department: Option<String>,
}
