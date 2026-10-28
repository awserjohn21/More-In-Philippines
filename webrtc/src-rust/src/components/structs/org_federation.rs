//! Rows and responses for the organization federation (`federation_orgs`, migration 120): the
//! public summary the /organizations page and the external leaderboard read, and the Host
//! Dashboard's private view with proof status, peers and verification notes.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

pub const PEER_NONE: &str = "none";
pub const PEER_PENDING: &str = "pending";
pub const PEER_ACTIVE: &str = "active";
pub const PEER_BLOCKED: &str = "blocked";

pub const PROOF_UNCHECKED: &str = "unchecked";
pub const PROOF_PROVED: &str = "proved";
pub const PROOF_FAILED: &str = "failed";

pub const SOURCE_SELF: &str = "self";

/// Every column is selected so the row mirrors the table; not all are read yet.
#[allow(dead_code)]
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct FederationOrg {
    pub id: i64,
    pub operator_pubkey: String,
    pub slug: String,
    pub name: String,
    pub portal_url: String,
    pub api_url: Option<String>,
    pub picture: Option<String>,
    pub relays: Vec<String>,
    pub registration_event: Option<serde_json::Value>,
    pub registration_created_at: Option<i64>,
    pub source: String,
    pub proof_status: String,
    pub proved_at: Option<DateTime<Utc>>,
    pub proof_error: Option<String>,
    pub peer_status: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// One approved peer's cached verified list, as far as counting needs it.
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct PeerListRow {
    pub org_id: i64,
    pub proof_status: String,
    pub peer_status: String,
    pub coords: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct SummaryHost {
    pub name: Option<String>,
    pub url: Option<String>,
    pub picture: Option<String>,
    pub coord: Option<String>,
}

/// Public view of one organization. No verifier identities and no notes.
#[derive(Debug, Serialize, PartialEq)]
pub struct SummaryOrg {
    pub coord: String,
    pub slug: String,
    pub name: String,
    pub url: String,
    pub picture: Option<String>,
    pub verified_by_count: i64,
    pub verified_by_us: bool,
    pub is_self: bool,
}

#[derive(Debug, Serialize)]
pub struct SummaryResponse {
    pub host: SummaryHost,
    pub orgs: Vec<SummaryOrg>,
}

/// Host Dashboard row: everything, including failed, blocked and pending organizations.
#[derive(Debug, Serialize)]
pub struct AdminOrg {
    pub id: i64,
    pub coord: String,
    pub slug: String,
    pub name: String,
    pub url: String,
    pub picture: Option<String>,
    pub source: String,
    pub proof_status: String,
    pub proof_error: Option<String>,
    pub proved_at: Option<DateTime<Utc>>,
    pub peer_status: String,
    pub verified_by_us: bool,
    pub note: Option<String>,
    pub verified_by_count: i64,
    pub is_self: bool,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct FederationState {
    pub last_published_set_id: Option<String>,
    pub last_published_coords: Vec<String>,
    pub last_sync_at: Option<DateTime<Utc>>,
    pub last_sync_error: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct AdminListResponse {
    pub orgs: Vec<AdminOrg>,
    pub state: FederationState,
}

#[derive(Debug, Deserialize)]
pub struct UrlBody {
    pub url: String,
    /// Optional signed kind-30779 registration, for a site whose relays this instance cannot read.
    #[serde(default)]
    pub registration: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
pub struct VerifyBody {
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct PeerBody {
    pub status: String,
}

#[derive(Debug, Serialize)]
pub struct HelloResponse {
    pub status: &'static str,
}

#[derive(Debug, Default, Serialize)]
pub struct SyncReport {
    /// Set when the sync did nothing because this instance is not configured for it.
    pub skipped: Option<String>,
    pub registrations_seen: usize,
    pub peers_polled: usize,
    pub proofs_run: usize,
    pub published: bool,
    pub errors: Vec<String>,
}
