//! Lawyer-to-lawyer matter referrals — request/response shapes for `api/referrals.rs`.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

/// What the referring lawyer sends. The referring lawyer is never in the body — it comes from
/// the JWT, so a caller cannot refer a matter as somebody else.
#[derive(Debug, Deserialize)]
pub struct CreateReferralRequest {
    pub referred_to_lawyer_id: i32,
    /// One of the *referring* lawyer's own open matters. Ownership is verified server-side;
    /// this is what identifies the case and its client.
    pub matter_id: i64,
    pub note: Option<String>,
}

/// `?role=` on the list endpoint: referrals I sent, or referrals sent to me.
#[derive(Debug, Deserialize)]
pub struct ListReferralsQuery {
    pub role: String,
    pub status: Option<String>,
}

/// The recipient's answer.
#[derive(Debug, Deserialize)]
pub struct RespondReferralRequest {
    pub status: String,
}

/// A referral joined to the counterparty npubs and the referred matter.
///
/// The npubs are what the frontend needs to resolve a display name from Nostr — `users` has no
/// name column, so every name in this app is resolved client-side from a kind-0 event.
///
/// The npub and matter fields are `Option` because the joins behind them are LEFT JOINs, and
/// because every query decoding into this struct must return each field by name or `try_get`
/// fails at runtime with `ColumnNotFound`; `Option` is the cheap insurance against a future query
/// that forgets one. `matter_id` itself is nullable in the schema until the contract migration
/// makes it NOT NULL, since a referral written by an image older than migration 076 has none.
#[derive(Debug, Serialize, Deserialize, FromRow)]
pub struct Referral {
    pub id: i64,
    pub referring_lawyer_id: i32,
    pub referred_to_lawyer_id: i32,
    pub matter_id: Option<i64>,
    pub note: Option<String>,
    pub status: String,
    pub created_at: DateTime<Utc>,
    pub responded_at: Option<DateTime<Utc>>,
    /// Joined from `users` — who sent it.
    pub referring_lawyer_npub: Option<String>,
    /// Joined from `users` — who it was sent to.
    pub referred_to_lawyer_npub: Option<String>,
    /// Joined from the referred matter's client, so a recipient can see whose matter it is
    /// without a second request.
    pub client_npub: Option<String>,
    /// Joined from the referred matter.
    pub matter_title: Option<String>,
}
