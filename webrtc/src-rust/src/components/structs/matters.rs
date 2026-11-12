//! Matters -- request/response shapes for `api/matters.rs`.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

/// `?status=` on the list endpoint. Absent means every matter the caller has.
///
/// Any one of `limit`, `offset` or `filter` switches the answer to one page (`MatterPage`) for the
/// Clients tab. The numbers are read leniently, like Counsel's lawyer directory: junk falls back
/// to the default rather than failing the page.
#[derive(Debug, Default, Deserialize)]
pub struct ListMattersQuery {
    pub status: Option<String>,
    pub limit: Option<String>,
    pub offset: Option<String>,
    /// `all`, `verify` (a booking is waiting on the lawyer) or `booked` (a session is ahead).
    pub filter: Option<String>,
    /// One matter by id, so a link to a client's file opens it even when it is not on the first
    /// page. Still scoped to the caller's own caseload.
    pub id: Option<String>,
}

/// How many matters fall under each Clients-tab filter, across every page.
#[derive(Debug, Serialize)]
pub struct MatterCounts {
    pub all: i64,
    pub verify: i64,
    pub booked: i64,
}

/// One page of the lawyer's matters: `GET /api/matters` with a paging option.
#[derive(Debug, Serialize)]
pub struct MatterPage {
    pub items: Vec<Matter>,
    /// Matters matching the active filter, across every page.
    pub total: i64,
    pub counts: MatterCounts,
    /// Bookings waiting on the lawyer across all their matters, for the "awaiting" chip.
    pub awaiting: i64,
}

/// A matter joined to its client's npub.
///
/// The npub is what the frontend needs to resolve a display name from Nostr -- `users` has no
/// name column, so every name in this app is resolved client-side from a kind-0 event. It is an
/// `Option` only because the join is a LEFT JOIN: `matters.client_id` is NOT NULL and cascades
/// on delete, so in practice it is always present.
#[derive(Debug, Serialize, Deserialize)]
pub struct Matter {
    pub id: i64,
    pub client_id: i32,
    pub client_npub: Option<String>,
    /// The lawyer handling the matter now -- not a permanent author; accepting a referral moves it.
    pub lawyer_id: i32,
    pub title: String,
    pub description: Option<String>,
    pub status: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub closed_at: Option<DateTime<Utc>>,
    /// Confirmed-or-pending consultations the *current* lawyer has booked on this matter
    /// (`status = 'booked'`). Counted in SQL so the client never has to infer it from a
    /// booking list. Scoped to the current lawyer: after a referral hands the matter over,
    /// the previous lawyer's bookings are history, not this lawyer's workload.
    pub consultations: i64,
    /// End of the most recent consultation already finished.
    pub last_consultation: Option<DateTime<Utc>>,
    /// Start of the soonest consultation still ahead.
    pub next_consultation: Option<DateTime<Utc>>,
    /// Booked consultations this lawyer has not yet confirmed -- the actionable number.
    pub awaiting_confirmation: i64,
}
