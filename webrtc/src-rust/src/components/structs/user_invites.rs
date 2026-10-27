//! Admin-provisioned account invites (Paralegal). See
//! `api::user_invites` for the handlers and `db/migrations/archive/010_user_invites_and_paralegal.sql`
//! for the schema. Raw invite tokens are never persisted -- only their SHA-256 hash is.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

/// Request payload for Super Admin ("Host") creating a new invite.
#[derive(Deserialize)]
pub struct CreateInviteRequest {
    pub invited_role: String,
    pub full_name: String,
    pub department: Option<String>,
}

/// One invite, as returned by the list endpoint. Never carries the raw token or its hash --
/// a consumed/expired link cannot be re-shown, only re-issued.
#[derive(Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct InviteItem {
    pub id: i64,
    pub invited_role: String,
    pub full_name: String,
    pub department: Option<String>,
    pub status: String,
    pub expires_at: DateTime<Utc>,
    pub used_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

/// How many invites each filter of the Host's Invites list holds. `all` is the other four
/// together: every invite is in exactly one of them.
#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct InviteCounts {
    pub active: i64,
    pub used: i64,
    pub expired: i64,
    pub revoked: i64,
    pub all: i64,
}

/// `GET /api/host/invites` response: one page of the chosen filter, its total, and every
/// filter's count for the pills.
#[derive(Debug, Serialize)]
pub struct InvitePage {
    pub items: Vec<InviteItem>,
    pub total: i64,
    pub counts: InviteCounts,
}

/// Public metadata for the accept-invite page, resolved from the path token.
#[derive(Debug, Serialize)]
pub struct InviteMetadata {
    pub invited_role: String,
    pub full_name: String,
    pub status: String,
    pub expires_at: DateTime<Utc>,
}

/// Request payload for redeeming an invite -- client has already generated a Nostr keypair
/// and submits only the public npub (private key never leaves the browser).
#[derive(Deserialize)]
pub struct RedeemInviteRequest {
    pub token: String,
    pub npub: String,
    #[serde(default)]
    pub client: crate::components::structs::auth::LoginClient,
}
