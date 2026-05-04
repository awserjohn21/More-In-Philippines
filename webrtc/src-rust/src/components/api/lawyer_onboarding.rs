use actix_web::{web, HttpRequest, HttpResponse, Responder};
use sqlx::PgPool;

use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::structs::auth::{PendingLawyerItem, ReviewLawyerRequest};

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

/// GET /api/superadmin/lawyers — returns all lawyer accounts with their approval status.
pub async fn list_pending(req: HttpRequest, pool: web::Data<PgPool>) -> impl Responder {
    if let Err(resp) = require_super_admin(&req) {
        return resp;
    }

    let result = sqlx::query_as::<_, PendingLawyerItem>(
        "SELECT
            u.id AS user_id,
            u.npub,
            u.approval_status,
            u.rejection_feedback,
            u.reviewed_at,
            s.full_name,
            s.country,
            s.lawyer_registry_website,
            s.classification_label,
            s.classification_confidence,
            s.created_at,
            s.id AS submission_id,
            s.status AS submission_status
         FROM users u
         LEFT JOIN LATERAL (
             SELECT id, full_name, country, lawyer_registry_website,
                    classification_label, classification_confidence,
                    created_at, status
             FROM affidavit_screening_submissions
             WHERE lawyer_id = u.id
             ORDER BY created_at DESC
             LIMIT 1
         ) s ON true
         WHERE u.is_lawyer = true
         ORDER BY s.created_at DESC NULLS LAST, u.id DESC",
    )
    .fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(items) => HttpResponse::Ok().json(items),
        Err(e) => {
            eprintln!("DB error fetching pending lawyers: {:?}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to fetch pending lawyers",
                "code": "DB_ERROR"
            }))
        }
    }
}

/// GET /api/superadmin/lawyers/{npub} — returns full detail for one lawyer.
pub async fn get_detail(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> impl Responder {
    if let Err(resp) = require_super_admin(&req) {
        return resp;
    }

    let npub = path.into_inner();

    let result = sqlx::query_as::<_, PendingLawyerItem>(
        "SELECT
            u.id AS user_id,
            u.npub,
            u.approval_status,
            u.rejection_feedback,
            u.reviewed_at,
            s.full_name,
            s.country,
            s.lawyer_registry_website,
            s.classification_label,
            s.classification_confidence,
            s.created_at,
            s.id AS submission_id,
            s.status AS submission_status
         FROM users u
         LEFT JOIN LATERAL (
             SELECT id, full_name, country, lawyer_registry_website,
                    classification_label, classification_confidence,
                    created_at, status
             FROM affidavit_screening_submissions
             WHERE lawyer_id = u.id
             ORDER BY created_at DESC
             LIMIT 1
         ) s ON true
         WHERE u.npub = $1",
    )
    .bind(npub)
    .fetch_optional(pool.get_ref())
    .await;

    match result {
        Ok(Some(item)) => HttpResponse::Ok().json(item),
        Ok(None) => HttpResponse::NotFound().json(serde_json::json!({
            "error": "User not found",
            "code": "NOT_FOUND"
        })),
        Err(e) => {
            eprintln!("DB error fetching lawyer detail: {:?}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "DB error",
                "code": "DB_ERROR"
            }))
        }
    }
}

/// POST /api/superadmin/lawyers/{npub}/approve
pub async fn approve_lawyer(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> impl Responder {
    if let Err(resp) = require_super_admin(&req) {
        return resp;
    }

    let npub = path.into_inner();

    match sqlx::query!(
        "UPDATE users SET approval_status = 'approved', reviewed_at = NOW() WHERE npub = $1",
        npub
    )
    .execute(pool.get_ref())
    .await
    {
        Ok(r) if r.rows_affected() == 0 => {
            HttpResponse::NotFound().json(serde_json::json!({
                "error": "User not found",
                "code": "NOT_FOUND"
            }))
        }
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({
            "status": "ok",
            "message": "Lawyer approved"
        })),
        Err(e) => {
            eprintln!("DB error approving lawyer: {:?}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "DB error",
                "code": "DB_ERROR"
            }))
        }
    }
}

/// POST /api/superadmin/lawyers/{npub}/reject
pub async fn reject_lawyer(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
    body: web::Json<ReviewLawyerRequest>,
) -> impl Responder {
    if let Err(resp) = require_super_admin(&req) {
        return resp;
    }

    let npub = path.into_inner();
    let feedback = body.feedback.as_deref().unwrap_or("");

    match sqlx::query!(
        "UPDATE users SET approval_status = 'rejected', rejection_feedback = $2, reviewed_at = NOW() WHERE npub = $1",
        npub,
        feedback
    )
    .execute(pool.get_ref())
    .await
    {
        Ok(r) if r.rows_affected() == 0 => {
            HttpResponse::NotFound().json(serde_json::json!({
                "error": "User not found",
                "code": "NOT_FOUND"
            }))
        }
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({
            "status": "ok",
            "message": "Lawyer rejected"
        })),
        Err(e) => {
            eprintln!("DB error rejecting lawyer: {:?}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "DB error",
                "code": "DB_ERROR"
            }))
        }
    }
}
