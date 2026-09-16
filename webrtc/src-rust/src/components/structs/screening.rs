use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

#[derive(Debug, Deserialize)]
pub struct CreateSubmissionRequest {
    pub lawyer_id: i32,
    pub certificate_key: String,
    pub note: Option<String>,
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
    pub certificate_key: String,
    pub status: String,
    pub reviewer_notes: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: Option<DateTime<Utc>>,
    pub classification_label: Option<String>,
    pub classification_confidence: Option<f64>,
    pub processing_state: Option<String>,
    /// The filled-in pro-bono form (migration 059). Deliberately opaque: the shape belongs to
    /// the submission flow and will churn while it is built, so the backend never deserializes
    /// it and a malformed blob cannot fail this query. NULL for a plain certificate submission,
    /// which is how a reader tells the two apart.
    pub form_data: Option<serde_json::Value>,
    /// The code reserved for this applicant when the lawyer approved it (migration 051).
    /// NULL until then — the join is LEFT precisely because a pending submission has none.
    pub pro_bono_code: Option<String>,
    /// Joined from `users`, so a reviewer sees who applied rather than a bare client_id.
    /// Optional despite the inner join — see the note on the join in `api/screening.rs`.
    pub client_npub: Option<String>,
}
