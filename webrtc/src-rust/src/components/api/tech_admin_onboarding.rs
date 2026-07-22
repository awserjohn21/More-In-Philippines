//! Tech Admin onboarding: pending-approval review queue (mirrors `lawyer_onboarding.rs`),
//! the approved-roster listing, and Head Tech Admin handoff.

use actix_web::{web, HttpRequest, HttpResponse, Responder};
use sqlx::PgPool;
use tracing::error;

use crate::components::api::aws::presign_document_key;
use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::structs::support_ticket::{
    PendingTechAdminItem, ReviewTechAdminRequest, TechAdminRosterItem,
};

/// See `lawyer_onboarding::resolve_image_key` — same TEMPORARY-while-S3-is-disabled shape.
async fn resolve_image_key(key: &Option<String>) -> Option<String> {
    match key.as_deref() {
        Some(k) if k.starts_with("data:") => Some(k.to_string()),
        Some(k) if !k.is_empty() => presign_document_key(k).await.ok(),
        _ => None,
    }
}

/// Tech Admin OR Super Admin — Super Admin accounts (which include paralegals doing lawyer
/// screening, not just the owner) get the same ticket-board access as a regular Tech Admin.
pub fn require_tech_admin(
    req: &HttpRequest,
) -> Result<crate::components::structs::auth::Claims, HttpResponse> {
    let claims = check_auth_bearer(req)?;
    if claims.role != "tech_admin" && claims.role != "super_admin" {
        return Err(HttpResponse::Forbidden().json(serde_json::json!({
            "error": "Tech admin access required",
            "code": "FORBIDDEN"
        })));
    }
    Ok(claims)
}

/// Head Tech Admin OR Super Admin — Super Admin retains override power over the approval
/// queue and Head handoff, per the product doc.
pub fn require_head_tech_admin(
    req: &HttpRequest,
) -> Result<crate::components::structs::auth::Claims, HttpResponse> {
    let claims = check_auth_bearer(req)?;
    if claims.role == "super_admin" || (claims.role == "tech_admin" && claims.is_head) {
        return Ok(claims);
    }
    Err(HttpResponse::Forbidden().json(serde_json::json!({
        "error": "Head tech admin or super admin access required",
        "code": "FORBIDDEN"
    })))
}

fn require_super_admin(req: &HttpRequest) -> Result<(), HttpResponse> {
    let claims = check_auth_bearer(req)?;
    if claims.role != "super_admin" {
        return Err(HttpResponse::Forbidden().json(serde_json::json!({
            "error": "Super admin access required",
            "code": "FORBIDDEN"
        })));
    }
    Ok(())
}

/// GET /api/techadmin/pending — pending Tech Admin applications.
pub async fn list_pending_tech_admins(req: HttpRequest, pool: web::Data<PgPool>) -> impl Responder {
    if let Err(resp) = require_head_tech_admin(&req) {
        return resp;
    }

    let result = sqlx::query_as::<_, PendingTechAdminItem>(
        "SELECT
            u.id AS user_id,
            u.npub,
            u.approval_status,
            u.rejection_feedback,
            u.reviewed_at,
            s.full_name,
            s.department,
            s.created_at,
            s.id AS submission_id,
            s.status AS submission_status,
            s.id_card_key,
            s.selfie_key
         FROM users u
         LEFT JOIN LATERAL (
             SELECT id, full_name, department, created_at, status, id_card_key, selfie_key
             FROM tech_admin_submissions
             WHERE tech_admin_id = u.id
             ORDER BY created_at DESC
             LIMIT 1
         ) s ON true
         WHERE u.is_tech_admin = true AND u.approval_status = 'pending'
         ORDER BY s.created_at DESC NULLS LAST, u.id DESC",
    )
    .fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(items) => HttpResponse::Ok().json(items),
        Err(e) => {
            error!(error = ?e, "[TECH_ADMIN] DB error fetching pending tech admins");
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to fetch pending tech admins",
                "code": "DB_ERROR"
            }))
        }
    }
}

/// GET /api/techadmin/pending/{npub} — detail for one applicant, with presigned image URLs.
pub async fn get_tech_admin_detail(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> impl Responder {
    if let Err(resp) = require_head_tech_admin(&req) {
        return resp;
    }
    let npub = path.into_inner();

    // Invite-created tech admins have no tech_admin_submissions row (that table backs only
    // the legacy self-registration vetting flow) -- their profile lives in
    // admin_persona_profiles instead. COALESCE full_name/department across both sources so
    // the detail view is complete regardless of which path the account came through;
    // submission-specific fields (id_card_key/selfie_key/submission_status) stay NULL for
    // invite-created accounts, which is expected -- there was no document to review.
    let result = sqlx::query_as::<_, PendingTechAdminItem>(
        "SELECT
            u.id AS user_id,
            u.npub,
            u.approval_status,
            u.rejection_feedback,
            u.reviewed_at,
            COALESCE(s.full_name, p.full_name) AS full_name,
            COALESCE(s.department, p.department) AS department,
            COALESCE(s.created_at, p.created_at) AS created_at,
            s.id AS submission_id,
            s.status AS submission_status,
            s.id_card_key,
            s.selfie_key
         FROM users u
         LEFT JOIN LATERAL (
             SELECT id, full_name, department, created_at, status, id_card_key, selfie_key
             FROM tech_admin_submissions
             WHERE tech_admin_id = u.id
             ORDER BY created_at DESC
             LIMIT 1
         ) s ON true
         LEFT JOIN LATERAL (
             SELECT full_name, department, created_at
             FROM admin_persona_profiles
             WHERE user_id = u.id AND role = 'tech_admin'
             ORDER BY created_at DESC
             LIMIT 1
         ) p ON true
         WHERE u.npub = $1 AND u.is_tech_admin = true",
    )
    .bind(npub)
    .fetch_optional(pool.get_ref())
    .await;

    match result {
        Ok(Some(item)) => {
            let id_card_url = resolve_image_key(&item.id_card_key).await;
            let selfie_url = resolve_image_key(&item.selfie_key).await;
            HttpResponse::Ok().json(serde_json::json!({
                "user_id": item.user_id,
                "npub": item.npub,
                "approval_status": item.approval_status,
                "rejection_feedback": item.rejection_feedback,
                "reviewed_at": item.reviewed_at,
                "full_name": item.full_name,
                "department": item.department,
                "created_at": item.created_at,
                "submission_id": item.submission_id,
                "submission_status": item.submission_status,
                "id_card_url": id_card_url,
                "selfie_url": selfie_url,
            }))
        }
        Ok(None) => HttpResponse::NotFound().json(serde_json::json!({
            "error": "Tech admin not found",
            "code": "NOT_FOUND"
        })),
        Err(e) => {
            error!(error = ?e, "[TECH_ADMIN] DB error fetching tech admin detail");
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "DB error",
                "code": "DB_ERROR"
            }))
        }
    }
}

/// POST /api/techadmin/{npub}/approve — approval alone never grants Head status; that's
/// only ever set by the migration's seed `UPDATE` or `set_head_tech_admin` below.
pub async fn approve_tech_admin(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> impl Responder {
    let claims = match require_head_tech_admin(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };
    let npub = path.into_inner();
    let npub_for_log = npub.clone();

    match sqlx::query!(
        "UPDATE users SET approval_status = 'approved', reviewed_at = NOW() WHERE npub = $1 AND is_tech_admin = true",
        npub
    )
    .execute(pool.get_ref())
    .await
    {
        Ok(r) if r.rows_affected() == 0 => HttpResponse::NotFound().json(serde_json::json!({
            "error": "Tech admin not found", "code": "NOT_FOUND"
        })),
        Ok(_) => {
            log_event(
                pool.get_ref(),
                LogEventParams {
                    category: "account_admin",
                    event_type: "account_admin.tech_admin_approved",
                    severity: "info",
                    actor_user_id: Some(claims.user_id),
                    actor_npub: Some(&claims.sub),
                    actor_role: Some(&claims.role),
                    message: "Legacy tech admin application approved",
                    details: Some(serde_json::json!({ "npub": npub_for_log })),
                },
            )
            .await;
            HttpResponse::Ok().json(serde_json::json!({ "status": "ok", "message": "Tech admin approved" }))
        }
        Err(e) => {
            error!(error = ?e, "[TECH_ADMIN] DB error approving tech admin");
            HttpResponse::InternalServerError().json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }))
        }
    }
}

/// POST /api/techadmin/{npub}/reject
pub async fn reject_tech_admin(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
    body: web::Json<ReviewTechAdminRequest>,
) -> impl Responder {
    let claims = match require_head_tech_admin(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };
    let npub = path.into_inner();
    let npub_for_log = npub.clone();
    let feedback = body.feedback.as_deref().unwrap_or("");

    match sqlx::query!(
        "UPDATE users SET approval_status = 'rejected', rejection_feedback = $2, reviewed_at = NOW()
         WHERE npub = $1 AND is_tech_admin = true",
        npub,
        feedback
    )
    .execute(pool.get_ref())
    .await
    {
        Ok(r) if r.rows_affected() == 0 => HttpResponse::NotFound().json(serde_json::json!({
            "error": "Tech admin not found", "code": "NOT_FOUND"
        })),
        Ok(_) => {
            log_event(
                pool.get_ref(),
                LogEventParams {
                    category: "account_admin",
                    event_type: "account_admin.tech_admin_rejected",
                    severity: "info",
                    actor_user_id: Some(claims.user_id),
                    actor_npub: Some(&claims.sub),
                    actor_role: Some(&claims.role),
                    message: "Legacy tech admin application rejected",
                    details: Some(serde_json::json!({ "npub": npub_for_log })),
                },
            )
            .await;
            HttpResponse::Ok()
                .json(serde_json::json!({ "status": "ok", "message": "Tech admin rejected" }))
        }
        Err(e) => {
            error!(error = ?e, "[TECH_ADMIN] DB error rejecting tech admin");
            HttpResponse::InternalServerError()
                .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }))
        }
    }
}

/// DELETE /api/techadmin/{npub}/delete
pub async fn delete_tech_admin(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> impl Responder {
    if let Err(resp) = require_head_tech_admin(&req) {
        return resp;
    }
    let npub = path.into_inner();

    match sqlx::query!(
        "DELETE FROM users WHERE npub = $1 AND is_tech_admin = true",
        npub
    )
    .execute(pool.get_ref())
    .await
    {
        Ok(r) if r.rows_affected() == 0 => HttpResponse::NotFound().json(serde_json::json!({
            "error": "Tech admin not found", "code": "NOT_FOUND"
        })),
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })),
        Err(e) => {
            error!(error = ?e, "[TECH_ADMIN] DB error deleting tech admin");
            HttpResponse::InternalServerError()
                .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }))
        }
    }
}

/// GET /api/techadmin/roster — all approved Tech Admins, for the Super Admin's Head picker.
pub async fn list_tech_admins(req: HttpRequest, pool: web::Data<PgPool>) -> impl Responder {
    if let Err(resp) = require_super_admin(&req) {
        return resp;
    }

    // COALESCE across the legacy self-registration table (tech_admin_submissions) and the
    // invite-created profile table (admin_persona_profiles) -- see get_tech_admin_detail
    // above for why both sources exist.
    let result = sqlx::query_as::<_, TechAdminRosterItem>(
        "SELECT
            u.id AS user_id,
            u.npub,
            u.is_head_tech_admin,
            COALESCE(s.full_name, p.full_name) AS full_name,
            COALESCE(s.department, p.department) AS department
         FROM users u
         LEFT JOIN LATERAL (
             SELECT full_name, department
             FROM tech_admin_submissions
             WHERE tech_admin_id = u.id
             ORDER BY created_at DESC
             LIMIT 1
         ) s ON true
         LEFT JOIN LATERAL (
             SELECT full_name, department
             FROM admin_persona_profiles
             WHERE user_id = u.id AND role = 'tech_admin'
             ORDER BY created_at DESC
             LIMIT 1
         ) p ON true
         WHERE u.is_tech_admin = true AND u.approval_status = 'approved'
         ORDER BY u.is_head_tech_admin DESC, u.id",
    )
    .fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(items) => HttpResponse::Ok().json(items),
        Err(e) => {
            error!(error = ?e, "[TECH_ADMIN] DB error fetching tech admin roster");
            HttpResponse::InternalServerError()
                .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }))
        }
    }
}

/// POST /api/techadmin/{npub}/set-head — Super-Admin-only hand-off. Deliberately *not*
/// `require_head_tech_admin`, so a compromised or departing Head can't re-grant themselves;
/// only Super Admin hands off Head status. Single transaction: unset the current Head, then
/// set the new one, so a bug here fails by having zero Heads momentarily, not by erroring
/// mid-request. The partial unique index on `users` still backstops this against ever
/// landing on two Heads.
pub async fn set_head_tech_admin(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> impl Responder {
    if let Err(resp) = require_super_admin(&req) {
        return resp;
    }
    let npub = path.into_inner();

    let mut tx = match pool.begin().await {
        Ok(t) => t,
        Err(e) => {
            error!(error = ?e, "[TECH_ADMIN] DB error starting set-head transaction");
            return HttpResponse::InternalServerError()
                .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }));
        }
    };

    if let Err(e) =
        sqlx::query!("UPDATE users SET is_head_tech_admin = false WHERE is_head_tech_admin = true")
            .execute(&mut *tx)
            .await
    {
        error!(error = ?e, "[TECH_ADMIN] DB error unsetting current head");
        return HttpResponse::InternalServerError()
            .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }));
    }

    let updated = sqlx::query!(
        "UPDATE users SET is_head_tech_admin = true
         WHERE npub = $1 AND is_tech_admin = true AND approval_status = 'approved'",
        npub
    )
    .execute(&mut *tx)
    .await;

    match updated {
        Ok(r) if r.rows_affected() == 0 => {
            // Roll back — otherwise we'd commit a state with zero Heads.
            let _ = tx.rollback().await;
            return HttpResponse::NotFound().json(serde_json::json!({
                "error": "Target is not an approved tech admin", "code": "NOT_FOUND"
            }));
        }
        Ok(_) => {}
        Err(e) => {
            error!(error = ?e, "[TECH_ADMIN] DB error setting new head");
            return HttpResponse::InternalServerError()
                .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }));
        }
    }

    if let Err(e) = tx.commit().await {
        error!(error = ?e, "[TECH_ADMIN] DB error committing set-head");
        return HttpResponse::InternalServerError()
            .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }));
    }

    HttpResponse::Ok()
        .json(serde_json::json!({ "status": "ok", "message": "Head tech admin updated" }))
}
