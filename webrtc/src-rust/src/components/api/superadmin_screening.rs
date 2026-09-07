use actix_web::{web, HttpResponse};
use sqlx::PgPool;
use tracing::error;

use crate::components::api::aws::presign_document_key;
use crate::components::api::screening::SUBMISSION_COLUMNS;
use crate::components::errors::ApiError;
use crate::components::services::storage;
use crate::components::structs::screening::ScreeningSubmission;

/// List item returned by GET /api/superadmin/screenings — includes the assigned
/// lawyer's name resolved via a lateral join on affidavit_screening_submissions.
#[derive(Debug, serde::Serialize, sqlx::FromRow)]
pub struct SuperAdminScreeningItem {
    pub id: i64,
    pub client_id: i32,
    pub lawyer_id: i32,
    pub lawyer_name: Option<String>,
    pub status: String,
    pub reviewer_notes: Option<String>,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub updated_at: Option<chrono::DateTime<chrono::Utc>>,
    pub classification_label: Option<String>,
    pub classification_confidence: Option<f64>,
    pub processing_state: Option<String>,
}

/// Resolves a certificate_key to a displayable URL.
/// Base64 data URLs are returned directly; S3 keys are presigned (10-min expiry).
async fn resolve_certificate_key(key: &str) -> Option<String> {
    if key.starts_with("data:") {
        Some(key.to_string())
    } else if !key.is_empty() {
        presign_document_key(key, storage::document_bucket())
            .await
            .ok()
    } else {
        None
    }
}

#[derive(serde::Deserialize)]
pub struct ScreeningStatusQuery {
    pub status: Option<String>,
}

#[derive(serde::Deserialize)]
pub struct RejectScreeningRequest {
    pub reviewer_notes: String,
}

/// GET /api/superadmin/screenings
/// Lists all CoI submissions. Optional ?status= filter (pending/approved/rejected).
pub async fn list_screenings(
    pool: web::Data<PgPool>,
    query: web::Query<ScreeningStatusQuery>,
) -> Result<HttpResponse, ApiError> {
    let result = if let Some(status) = &query.status {
        sqlx::query_as::<_, SuperAdminScreeningItem>(
            "SELECT ss.id, ss.client_id, ss.lawyer_id,
                    COALESCE(sub.full_name, u.npub) AS lawyer_name,
                    ss.status, ss.reviewer_notes,
                    ss.created_at, ss.updated_at,
                    ss.classification_label, ss.classification_confidence,
                    ss.processing_state
             FROM screening_submissions ss
             LEFT JOIN users u ON u.id = ss.lawyer_id
             LEFT JOIN LATERAL (
                 SELECT full_name
                 FROM affidavit_screening_submissions
                 WHERE lawyer_id = ss.lawyer_id
                   AND full_name IS NOT NULL
                   AND full_name <> ''
                 ORDER BY created_at DESC
                 LIMIT 1
             ) sub ON true
             WHERE ss.status = $1
             ORDER BY ss.created_at DESC",
        )
        .bind(status)
        .fetch_all(pool.get_ref())
        .await
    } else {
        sqlx::query_as::<_, SuperAdminScreeningItem>(
            "SELECT ss.id, ss.client_id, ss.lawyer_id,
                    COALESCE(sub.full_name, u.npub) AS lawyer_name,
                    ss.status, ss.reviewer_notes,
                    ss.created_at, ss.updated_at,
                    ss.classification_label, ss.classification_confidence,
                    ss.processing_state
             FROM screening_submissions ss
             LEFT JOIN users u ON u.id = ss.lawyer_id
             LEFT JOIN LATERAL (
                 SELECT full_name
                 FROM affidavit_screening_submissions
                 WHERE lawyer_id = ss.lawyer_id
                   AND full_name IS NOT NULL
                   AND full_name <> ''
                 ORDER BY created_at DESC
                 LIMIT 1
             ) sub ON true
             ORDER BY ss.created_at DESC",
        )
        .fetch_all(pool.get_ref())
        .await
    };

    let submissions = result.map_err(|e| {
        error!(error = ?e, "DB error listing screenings");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(submissions))
}

/// GET /api/superadmin/screenings/{id}
/// Returns full detail including resolved certificate image URL.
pub async fn get_screening(
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    let id = path.into_inner();

    // Reuses screening::SUBMISSION_COLUMNS (and its joins) rather than a hand-written
    // column list: ScreeningSubmission also carries `pro_bono_code`/`client_npub`, and a
    // SELECT missing either fails at runtime with a FromRow ColumnNotFound, not at compile
    // time -- this endpoint 500'd on exactly that.
    let result = sqlx::query_as::<_, ScreeningSubmission>(&format!(
        "SELECT {SUBMISSION_COLUMNS}
         FROM screening_submissions s
         LEFT JOIN pro_bono_codes pbc ON pbc.screening_submission_id = s.id
         JOIN users cu ON cu.id = s.client_id
         WHERE s.id = $1"
    ))
    .bind(id)
    .fetch_optional(pool.get_ref())
    .await;

    match result {
        Ok(Some(sub)) => {
            let certificate_url = resolve_certificate_key(&sub.certificate_key).await;
            Ok(HttpResponse::Ok().json(serde_json::json!({
                "id": sub.id,
                "client_id": sub.client_id,
                "lawyer_id": sub.lawyer_id,
                "certificate_url": certificate_url,
                "status": sub.status,
                "reviewer_notes": sub.reviewer_notes,
                "created_at": sub.created_at,
                "updated_at": sub.updated_at,
                "classification_label": sub.classification_label,
                "classification_confidence": sub.classification_confidence,
                "processing_state": sub.processing_state,
            })))
        }
        Ok(None) => Err(ApiError::NotFound("Submission not found".into())),
        Err(e) => {
            error!(error = ?e, id, "DB error fetching screening");
            Err(ApiError::Db(e))
        }
    }
}

/// POST /api/superadmin/screenings/{id}/approve
pub async fn approve_screening(
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    let id = path.into_inner();

    let result = sqlx::query!(
        "UPDATE screening_submissions SET status = 'approved', updated_at = NOW() WHERE id = $1",
        id
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, id, "DB error approving screening");
        ApiError::Db(e)
    })?;

    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound("Submission not found".into()));
    }

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "status": "ok", "message": "Screening approved"
    })))
}

/// POST /api/superadmin/screenings/{id}/reject
/// reviewer_notes is required.
pub async fn reject_screening(
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
    body: web::Json<RejectScreeningRequest>,
) -> Result<HttpResponse, ApiError> {
    let id = path.into_inner();
    let notes = body.reviewer_notes.trim();

    if notes.is_empty() {
        return Err(ApiError::BadRequest(
            "reviewer_notes is required for rejection".into(),
        ));
    }

    let result = sqlx::query!(
        "UPDATE screening_submissions
         SET status = 'rejected', reviewer_notes = $2, updated_at = NOW()
         WHERE id = $1",
        id,
        notes
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, id, "DB error rejecting screening");
        ApiError::Db(e)
    })?;

    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound("Submission not found".into()));
    }

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "status": "ok", "message": "Screening rejected"
    })))
}
