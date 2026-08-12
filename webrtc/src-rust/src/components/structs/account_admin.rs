//! DTOs for the role-agnostic account-administration surface (`api::account_admin`) —
//! deactivate/reactivate/delete for any approved admin persona (tech_admin, paralegal).

use chrono::{DateTime, Utc};
use serde::Serialize;

/// One row in the combined Tech Admin + Paralegal roster.
///
/// Generalizes the old tech-admin-only roster: paralegals have no `tech_admin_submissions`
/// row (that table backs only the legacy self-registration vetting flow — see
/// `api::tech_admin_onboarding::get_tech_admin_detail`), so `full_name`/`department` for a
/// paralegal always come from `admin_persona_profiles`.
#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct AccountRosterItem {
    pub user_id: i32,
    pub npub: String,
    /// `"tech_admin"` or `"paralegal"` — which invite/self-registration path created this
    /// account. Drives which controls the frontend shows (only tech admins can hold Head).
    pub persona: String,
    pub is_head_tech_admin: bool,
    pub deactivated_at: Option<DateTime<Utc>>,
    pub full_name: Option<String>,
    pub department: Option<String>,
}
