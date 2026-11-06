//! Rows and responses for the registry of MoreInLaw organizations (`host_organizations`,
//! migration 109), which only the maintainer instance fills. The public list is what the phone
//! app reads to show organizations; the admin list and actions back the Host Dashboard panel
//! where the maintainer approves a Host that applied.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

pub const STATUS_PENDING: &str = "pending";
pub const STATUS_ACTIVE: &str = "active";
pub const STATUS_SUSPENDED: &str = "suspended";
pub const STATUS_REMOVED: &str = "removed";

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct HostOrganization {
    pub id: i32,
    pub slug: String,
    pub name: String,
    pub portal_url: String,
    pub api_url: Option<String>,
    pub operator_npub: String,
    pub relays: Vec<String>,
    pub geohash: Option<String>,
    pub status: String,
    pub url_verified_at: Option<DateTime<Utc>>,
    pub registration_created_at: DateTime<Utc>,
    pub directory_event_id: Option<String>,
    pub directory_published_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// One row of the Host Dashboard registry table.
#[derive(Debug, Serialize)]
pub struct HostOrganizationAdmin {
    pub id: i32,
    pub slug: String,
    pub name: String,
    pub portal_url: String,
    pub api_url: String,
    pub operator_npub: String,
    pub relays: Vec<String>,
    pub geohash: Option<String>,
    pub status: String,
    pub url_verified: bool,
    pub url_verified_at: Option<DateTime<Utc>>,
    pub directory_published_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// What the phone app may know about an active organization. No operator key to rotate, no
/// event ids, no internal status: just enough to list it and reach it.
#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct PublicHostOrganization {
    pub slug: String,
    pub name: String,
    pub portal_url: String,
    pub api_url: String,
    pub geohash: Option<String>,
}

/// `GET /api/host_identity`: how the maintainer instance checks that a registration's URL is
/// really controlled by the Host that signed it.
#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct HostIdentityResponse {
    pub slug: String,
    pub operator_npub: String,
    /// The directory name, shown as the organization header in the phone app's pages. Optional so
    /// an older Host's answer, which has none, still parses during registration checks.
    #[serde(default)]
    pub name: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct IngestReport {
    pub inserted: u32,
    pub updated: u32,
    pub ignored: u32,
    pub rejected: u32,
    pub invalid: u32,
}

#[derive(Debug, Serialize)]
pub struct RepublishAllResponse {
    pub published: u32,
    pub failed: u32,
}
