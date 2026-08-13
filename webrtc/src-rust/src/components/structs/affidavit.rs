use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

#[derive(Debug, Deserialize)]
pub struct CreateAffidavitSubmissionRequest {
    pub npub: Option<String>,
    pub affidavit_key: String,
    pub id_card_key: String,
    pub full_name: String,
    pub country: String,
    pub address: String,
    pub lawyer_registry_website: Option<String>,
    /// Set only when IBP (or an equivalent registry) verification actually succeeded during
    /// the idVerification step — distinct from `lawyer_registry_website`, which is the
    /// lawyer's own self-reported link. Presence of this field is itself the "verified" signal.
    pub verified_registry_url: Option<String>,
    /// The live-check selfie and its face-match distance against the reference photo.
    ///
    /// Supplied here because the client creates the submission only *after* face
    /// verification passes — a failed identity check produces no submission at all, so a row
    /// can be born with its selfie already attached instead of being patched in afterwards.
    /// Optional so the older PATCH-afterwards flow and any unlinked caller still work.
    #[serde(default)]
    pub selfie_key: Option<String>,
    #[serde(default)]
    pub face_match_distance: Option<f64>,
}

#[derive(Debug, Deserialize)]
pub struct ListAffidavitQuery {
    pub npub: String,
    pub status: Option<String>,
}

#[derive(Serialize)]
pub struct AffidavitStatusView {
    pub id: i64,
    pub status: String,
    pub processing_state: Option<String>,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub updated_at: Option<chrono::DateTime<chrono::Utc>>,
}

#[derive(Debug, Serialize, Deserialize, FromRow)]
pub struct AffidavitScreeningSubmission {
    pub id: i64,
    pub lawyer_id: Option<i32>,
    pub affidavit_key: String,
    pub id_card_key: String,
    pub full_name: String,
    pub country: String,
    pub address: String,
    pub lawyer_registry_website: Option<String>,
    pub status: String,
    pub reviewer_notes: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: Option<DateTime<Utc>>,
    pub classification_label: Option<String>,
    pub classification_confidence: Option<f64>,
    pub compliance_fields: Option<serde_json::Value>,
    pub processing_state: Option<String>,
    pub face_match_distance: Option<f64>,
    pub verified_registry_url: Option<String>,
    pub generic_verification_state: Option<String>,
    pub generic_verification_matched: Option<bool>,
    pub generic_verification_confidence: Option<f64>,
    pub generic_verification_source_url: Option<String>,
    pub generic_verification_checked_at: Option<DateTime<Utc>>,
}
