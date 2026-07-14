use actix_web::{web, HttpRequest, HttpResponse, Responder};
use sqlx::PgPool;

use crate::components::api::aws::presign_document_key;
use crate::components::authentication::global_auth::check_auth_bearer;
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

fn require_super_admin(req: &HttpRequest) -> Result<(), HttpResponse> {
    let claims = match check_auth_bearer(req) {
        Ok(c) => c,
        Err(resp) => return Err(resp),
    };
    if claims.role != "super_admin" {
        return Err(HttpResponse::Forbidden().json(serde_json::json!({
            "error": "Super admin access required",
            "code": "FORBIDDEN"
        })));
    }
    Ok(())
}

/// Resolves a certificate_key to a displayable URL.
/// Base64 data URLs are returned directly; S3 keys are presigned (10-min expiry).
async fn resolve_certificate_key(key: &str) -> Option<String> {
    if key.starts_with("data:") {
        Some(key.to_string())
    } else if !key.is_empty() {
        presign_document_key(key).await.ok()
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
    req: HttpRequest,
    pool: web::Data<PgPool>,
    query: web::Query<ScreeningStatusQuery>,
) -> impl Responder {
    if let Err(resp) = require_super_admin(&req) {
        return resp;
    }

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

    match result {
        Ok(submissions) => HttpResponse::Ok().json(submissions),
        Err(e) => {
            eprintln!("DB error listing screenings: {:?}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "DB error", "code": "DB_ERROR"
            }))
        }
    }
}

/// GET /api/superadmin/screenings/{id}
/// Returns full detail including resolved certificate image URL.
pub async fn get_screening(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
) -> impl Responder {
    if let Err(resp) = require_super_admin(&req) {
        return resp;
    }

    let id = path.into_inner();

    let result = sqlx::query_as::<_, ScreeningSubmission>(
        "SELECT id, client_id, lawyer_id, certificate_key, status, reviewer_notes,
                created_at, updated_at, classification_label, classification_confidence,
                processing_state
         FROM screening_submissions
         WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(pool.get_ref())
    .await;

    match result {
        Ok(Some(sub)) => {
            let certificate_url = resolve_certificate_key(&sub.certificate_key).await;
            HttpResponse::Ok().json(serde_json::json!({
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
            }))
        }
        Ok(None) => HttpResponse::NotFound().json(serde_json::json!({
            "error": "Submission not found", "code": "NOT_FOUND"
        })),
        Err(e) => {
            eprintln!("DB error fetching screening {}: {:?}", id, e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "DB error", "code": "DB_ERROR"
            }))
        }
    }
}

/// POST /api/superadmin/screenings/{id}/approve
pub async fn approve_screening(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
) -> impl Responder {
    if let Err(resp) = require_super_admin(&req) {
        return resp;
    }

    let id = path.into_inner();

    match sqlx::query!(
        "UPDATE screening_submissions SET status = 'approved', updated_at = NOW() WHERE id = $1",
        id
    )
    .execute(pool.get_ref())
    .await
    {
        Ok(r) if r.rows_affected() == 0 => HttpResponse::NotFound().json(serde_json::json!({
            "error": "Submission not found", "code": "NOT_FOUND"
        })),
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({
            "status": "ok", "message": "Screening approved"
        })),
        Err(e) => {
            eprintln!("DB error approving screening {}: {:?}", id, e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "DB error", "code": "DB_ERROR"
            }))
        }
    }
}

/// POST /api/superadmin/screenings/{id}/reject
/// reviewer_notes is required.
pub async fn reject_screening(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
    body: web::Json<RejectScreeningRequest>,
) -> impl Responder {
    if let Err(resp) = require_super_admin(&req) {
        return resp;
    }

    let id = path.into_inner();
    let notes = body.reviewer_notes.trim();

    if notes.is_empty() {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "error": "reviewer_notes is required for rejection",
            "code": "VALIDATION_ERROR"
        }));
    }

    match sqlx::query!(
        "UPDATE screening_submissions
         SET status = 'rejected', reviewer_notes = $2, updated_at = NOW()
         WHERE id = $1",
        id,
        notes
    )
    .execute(pool.get_ref())
    .await
    {
        Ok(r) if r.rows_affected() == 0 => HttpResponse::NotFound().json(serde_json::json!({
            "error": "Submission not found", "code": "NOT_FOUND"
        })),
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({
            "status": "ok", "message": "Screening rejected"
        })),
        Err(e) => {
            eprintln!("DB error rejecting screening {}: {:?}", id, e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "DB error", "code": "DB_ERROR"
            }))
        }
    }
}
