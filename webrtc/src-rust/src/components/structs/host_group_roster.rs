//! DTOs for `GET /api/superadmin/host_group/roster` and
//! `POST /api/superadmin/host_group/roster/republish`.

use serde::Serialize;

/// One member of the host-group roster, as currently reflected in Postgres (not a relay
/// round-trip — see `services::nostr_roster`).
#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct HostGroupRosterMember {
    pub user_id: i32,
    pub npub: String,
}

/// `GET /api/superadmin/host_group/roster` response.
#[derive(Debug, Serialize)]
pub struct HostGroupRosterResponse {
    pub members: Vec<HostGroupRosterMember>,
    pub last_event_id: Option<String>,
    pub last_published_at: Option<chrono::DateTime<chrono::Utc>>,
    pub member_count: i32,
}

/// `POST /api/superadmin/host_group/roster/republish` response.
#[derive(Debug, Serialize)]
pub struct RepublishHostGroupRosterResponse {
    pub event_id: String,
    pub member_count: i32,
}
