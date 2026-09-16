//! Lawyer-to-lawyer matter referrals — request/response shapes for `api/referrals.rs`.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

/// What the referring lawyer sends. The referring lawyer is never in the body — it comes from
/// the JWT, so a caller cannot refer a matter as somebody else.
#[derive(Debug, Deserialize)]
pub struct CreateReferralRequest {
    pub referred_to_lawyer_id: i32,
    /// One of the *referring* lawyer's own bookings. Ownership is verified server-side; this
    /// is what identifies the matter and its client.
    pub booking_id: i64,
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

/// A referral joined to the counterparty npubs and the referred booking.
///
/// The npubs are what the frontend needs to resolve a display name from Nostr — `users` has no
/// name column, so every name in this app is resolved client-side from a kind-0 event.
///
/// Both npub fields and the booking fields are `Option` despite their inner joins: every query
/// decoding into this struct must return each field by name or `try_get` fails at runtime with
/// `ColumnNotFound`, and `Option` is the cheap insurance against a future query that forgets one.
#[derive(Debug, Serialize, Deserialize, FromRow)]
pub struct Referral {
    pub id: i64,
    pub referring_lawyer_id: i32,
    pub referred_to_lawyer_id: i32,
    pub booking_id: i64,
    pub note: Option<String>,
    pub status: String,
    pub created_at: DateTime<Utc>,
    pub responded_at: Option<DateTime<Utc>>,
    /// Joined from `users` — who sent it.
    pub referring_lawyer_npub: Option<String>,
    /// Joined from `users` — who it was sent to.
    pub referred_to_lawyer_npub: Option<String>,
    /// Joined from the referred booking, so a recipient can see the matter without a second
    /// request: whose it is and when it is.
    pub client_npub: Option<String>,
    pub booking_start_time: Option<DateTime<Utc>>,
    pub booking_end_time: Option<DateTime<Utc>>,
}
