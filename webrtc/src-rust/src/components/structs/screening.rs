use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

#[derive(Debug, Deserialize)]
pub struct CreateSubmissionRequest {
    pub lawyer_id: i32,
    /// Required in the Philippines (or with no country set); a client elsewhere has no
    /// Certificate of Indigency to give. See `certificate_required`.
    #[serde(default)]
    pub certificate_key: Option<String>,
    pub note: Option<String>,
    /// Filled-out Qualified Beneficiary Declaration, or `None` for a plain
    /// certificate-of-indigency submission — which is exactly how the reviewer tells the two
    /// apart (`form_data IS NOT NULL`), so there is no `kind` discriminator to keep in step.
    ///
    /// Held as an opaque `Value` on purpose: migration 059 is explicit that the shape belongs
    /// to the submission flow and will churn while the form is built. Giving it a Rust struct
    /// here would put every field revision through a backend change for no gain — nothing on
    /// this side reads it, and the reviewer renders it structurally.
    pub form_data: Option<serde_json::Value>,
    /// The signed, printed declaration the client uploaded, if any. A column of its own (not a
    /// key inside `form_data`) so document access can be checked against it: a key nothing
    /// tracks is never presigned.
    pub signed_declaration_key: Option<String>,
    /// Whether the client's device was in the Philippines when asking: `in_philippines`,
    /// `outside_philippines` or `not_checked`. Worked out on the device; coordinates never sent.
    #[serde(default)]
    pub location_check: Option<String>,
    /// Why the client asks, required when there is no certificate (outside the Philippines).
    #[serde(default)]
    pub reason: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ListSubmissionsQuery {
    pub role: String,
    pub status: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateDecisionRequest {
    pub status: String,
    pub reviewer_notes: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, FromRow)]
pub struct ScreeningSubmission {
    pub id: i64,
    pub client_id: i32,
    pub lawyer_id: i32,
    /// NULL for a request from outside the Philippines (migration 113).
    pub certificate_key: Option<String>,
    pub status: String,
    pub reviewer_notes: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: Option<DateTime<Utc>>,
    /// The filled-in pro-bono form (migration 059). Deliberately opaque: the shape belongs to
    /// the submission flow and will churn while it is built, so the backend never deserializes
    /// it and a malformed blob cannot fail this query. NULL for a plain certificate submission,
    /// which is how a reader tells the two apart.
    pub form_data: Option<serde_json::Value>,
    pub signed_declaration_key: Option<String>,
    /// Set when the lawyer decides. The form stays readable (and restorable by clearing this)
    /// until the retention sweep hard-deletes it a few days later.
    pub form_soft_deleted_at: Option<DateTime<Utc>>,
    /// When the lawyer first saved this form's files (migration 136). Set once and never
    /// cleared, so re-downloading does not reset it; NULL means still unsaved.
    pub form_downloaded_at: Option<DateTime<Utc>>,
    /// Joined from `users`, so a reviewer sees who applied rather than a bare client_id.
    /// Optional despite the inner join — see the note on the join in `api/screening.rs`.
    pub client_npub: Option<String>,
    /// The client's country when asking, and whether their device was in the Philippines
    /// (migration 113), so the lawyer can weigh a request without a certificate.
    pub client_country: Option<String>,
    pub location_check: Option<String>,
    pub reason: Option<String>,
    /// Whether the lawyer let this client message them (migration 132). The queue's Allow chat.
    #[serde(default)]
    pub chat_allowed: bool,
    /// The approval's code was spent (booked, or the booking was later cancelled): the client's
    /// Consultations stops offering to book with it.
    pub code_used: bool,
}
