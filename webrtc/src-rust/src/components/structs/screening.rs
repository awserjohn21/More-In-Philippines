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
    pub pro_bono_code: Option<String>,
    pub client_npub: Option<String>,
}
