//! What a server answers when asked who it is: its short name, operator key and directory name.
//! Another server compares this with an organization's signed registration, so a wrong answer
//! leaves that organization unproved or unlisted.
//!
//! This runs when the user's organization applies to the directory or is proved by another
//! organization. Users would report "address check failed" or a missing organization header.

use serde::{Deserialize, Serialize};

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
