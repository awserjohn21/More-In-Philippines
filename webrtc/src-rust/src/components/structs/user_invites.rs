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
