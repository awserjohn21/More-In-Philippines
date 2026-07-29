//! Tech Admin onboarding: pending-approval review queue (mirrors `lawyer_onboarding.rs`),
//! the approved-roster listing, and Head Tech Admin handoff.

use actix_web::{web, HttpRequest, HttpResponse};
use sqlx::PgPool;
use tracing::error;

use crate::components::api::aws::presign_document_key;
use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::errors::ApiError;
use crate::components::services::account_lifecycle::{
    deactivate_account, hard_delete_account, reactivate_account,
};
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

// `require_tech_admin` was removed: the ticket board and audit log are now gated by the tab
// authorization matrix (`authentication::tab_guard::require_tab_access`/`require_any_tab_access`),
// which also grants the newly-eligible `paralegal` role, bounded by the ceiling. The onboarding
// queue/roster/Head-handoff endpoints below are NOT tab-scoped and keep their own guards.

/// Head Tech Admin OR Super Admin — Super Admin retains override power over the approval
/// queue and Head handoff, per the product doc.
pub fn require_head_tech_admin(
    req: &HttpRequest,
) -> Result<crate::components::structs::auth::Claims, ApiError> {
    let claims = check_auth_bearer(req)?;
    if claims.role == "super_admin" || (claims.role == "tech_admin" && claims.is_head) {
        return Ok(claims);
    }
    Err(ApiError::Forbidden(
        "Head tech admin or super admin access required".into(),
    ))
}

fn require_super_admin(req: &HttpRequest) -> Result<(), ApiError> {
    let claims = check_auth_bearer(req)?;
    if claims.role != "super_admin" {
        return Err(ApiError::Forbidden("Super admin access required".into()));
    }
    Ok(())
}

/// GET /api/techadmin/pending — pending Tech Admin applications.
pub async fn list_pending_tech_admins(
    req: HttpRequest,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    require_head_tech_admin(&req)?;

    let result = sqlx::query_as::<_, PendingTechAdminItem>(
        "SELECT
            u.id AS user_id,
            u.npub,
            u.approval_status,
            u.rejection_feedback,
            u.reviewed_at,
            u.deactivated_at,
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

    let items = result.map_err(|e| {
        error!(error = ?e, "[TECH_ADMIN] DB error fetching pending tech admins");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(items))
}

/// GET /api/techadmin/pending/{npub} — detail for one applicant, with presigned image URLs.
pub async fn get_tech_admin_detail(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> Result<HttpResponse, ApiError> {
    require_head_tech_admin(&req)?;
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
            u.deactivated_at,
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
            Ok(HttpResponse::Ok().json(serde_json::json!({
                "user_id": item.user_id,
                "npub": item.npub,
                "approval_status": item.approval_status,
                "rejection_feedback": item.rejection_feedback,
                "reviewed_at": item.reviewed_at,
                "deactivated_at": item.deactivated_at,
                "full_name": item.full_name,
                "department": item.department,
                "created_at": item.created_at,
                "submission_id": item.submission_id,
                "submission_status": item.submission_status,
                "id_card_url": id_card_url,
                "selfie_url": selfie_url,
            })))
        }
        Ok(None) => Err(ApiError::NotFound("Tech admin not found".into())),
        Err(e) => {
            error!(error = ?e, "[TECH_ADMIN] DB error fetching tech admin detail");
            Err(ApiError::Db(e))
        }
    }
}

/// POST /api/techadmin/{npub}/approve — approval alone never grants Head status; that's
/// only ever set by the migration's seed `UPDATE` or `set_head_tech_admin` below.
pub async fn approve_tech_admin(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> Result<HttpResponse, ApiError> {
    let claims = require_head_tech_admin(&req)?;
    let npub = path.into_inner();
    let npub_for_log = npub.clone();

    let result = sqlx::query!(
        "UPDATE users SET approval_status = 'approved', reviewed_at = NOW() WHERE npub = $1 AND is_tech_admin = true",
        npub
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "[TECH_ADMIN] DB error approving tech admin");
        ApiError::Db(e)
    })?;

    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound("Tech admin not found".into()));
    }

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

    Ok(HttpResponse::Ok()
        .json(serde_json::json!({ "status": "ok", "message": "Tech admin approved" })))
}

/// POST /api/techadmin/{npub}/reject
pub async fn reject_tech_admin(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
    body: web::Json<ReviewTechAdminRequest>,
) -> Result<HttpResponse, ApiError> {
    let claims = require_head_tech_admin(&req)?;
    let npub = path.into_inner();
    let npub_for_log = npub.clone();
    let feedback = body.feedback.as_deref().unwrap_or("");

    let result = sqlx::query!(
        "UPDATE users SET approval_status = 'rejected', rejection_feedback = $2, reviewed_at = NOW()
         WHERE npub = $1 AND is_tech_admin = true",
        npub,
        feedback
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "[TECH_ADMIN] DB error rejecting tech admin");
        ApiError::Db(e)
    })?;

    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound("Tech admin not found".into()));
    }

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

    Ok(HttpResponse::Ok()
        .json(serde_json::json!({ "status": "ok", "message": "Tech admin rejected" })))
}

/// A tech admin targeted by a removal action, after the shared guards have passed.
struct RemovalTarget {
    user_id: i32,
    deactivated: bool,
}

/// Resolves the target and applies the guards shared by delete/deactivate/reactivate.
///
/// Two refusals, both 403:
/// - **Self**: an admin removing their own account locks themselves out mid-request and, if they
///   are the last Head, leaves the approval queue unattended.
/// - **The current Head**: `set_head_tech_admin` goes to some length to guarantee the system is
///   never left with zero Heads; letting the Head be deleted straight out would walk around that.
///   Hand off Head status first, then remove the account.
async fn resolve_removal_target(
    pool: &PgPool,
    npub: &str,
    claims: &crate::components::structs::auth::Claims,
) -> Result<RemovalTarget, ApiError> {
    let row = sqlx::query!(
        "SELECT id, is_head_tech_admin, deactivated_at
         FROM users WHERE npub = $1 AND is_tech_admin = true",
        npub
    )
    .fetch_optional(pool)
    .await
    .map_err(|e| {
        error!(error = ?e, "[TECH_ADMIN] DB error resolving removal target");
        ApiError::Db(e)
    })?
    .ok_or_else(|| ApiError::NotFound("Tech admin not found".into()))?;

    if row.id == claims.user_id {
        return Err(ApiError::Forbidden(
            "You cannot remove your own account".into(),
        ));
    }

    if row.is_head_tech_admin {
        return Err(ApiError::Forbidden(
            "Hand off Head Tech Admin status before removing this account".into(),
        ));
    }

    Ok(RemovalTarget {
        user_id: row.id,
        deactivated: row.deactivated_at.is_some(),
    })
}

/// DELETE /api/techadmin/pending/{npub}/delete
/// Permanent removal, refused (409 `ACCOUNT_HAS_HISTORY`) for any account that filed, was
/// assigned, escalated, or issued anything -- deactivate those instead. Before migration 019
/// this endpoint could not delete anybody at all: `tech_admin_submissions` and
/// `admin_persona_profiles` both referenced `users` with the default `NO ACTION`, so every
/// realistic account hit an FK violation that surfaced as an opaque 500.
pub async fn delete_tech_admin(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> Result<HttpResponse, ApiError> {
    let claims = require_head_tech_admin(&req)?;
    let npub = path.into_inner();

    let target = resolve_removal_target(pool.get_ref(), &npub, &claims).await?;
    hard_delete_account(pool.get_ref(), target.user_id, &npub, &claims).await?;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })))
}

/// POST /api/techadmin/pending/{npub}/deactivate
///
/// The default removal action: reversible, keeps every record intact, and revokes the account's
/// refresh token so the session dies within the access-token TTL.
pub async fn deactivate_tech_admin(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> Result<HttpResponse, ApiError> {
    let claims = require_head_tech_admin(&req)?;
    let npub = path.into_inner();

    let target = resolve_removal_target(pool.get_ref(), &npub, &claims).await?;
    if target.deactivated {
        // Already deactivated -- report success rather than erroring on a double-click.
        return Ok(HttpResponse::Ok().json(serde_json::json!({
            "status": "ok",
            "message": "Tech admin already deactivated"
        })));
    }

    deactivate_account(pool.get_ref(), target.user_id, &npub, &claims).await?;

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "status": "ok",
        "message": "Tech admin deactivated"
    })))
}

/// POST /api/techadmin/pending/{npub}/reactivate
pub async fn reactivate_tech_admin(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> Result<HttpResponse, ApiError> {
    let claims = require_head_tech_admin(&req)?;
    let npub = path.into_inner();

    let target = resolve_removal_target(pool.get_ref(), &npub, &claims).await?;
    reactivate_account(pool.get_ref(), target.user_id, &npub, &claims).await?;

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "status": "ok",
        "message": "Tech admin reactivated"
    })))
}

/// GET /api/techadmin/roster — all approved Tech Admins, for the Super Admin's Head picker.
pub async fn list_tech_admins(
    req: HttpRequest,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    require_super_admin(&req)?;

    // COALESCE across the legacy self-registration table (tech_admin_submissions) and the
    // invite-created profile table (admin_persona_profiles) -- see get_tech_admin_detail
    // above for why both sources exist.
    let result = sqlx::query_as::<_, TechAdminRosterItem>(
        "SELECT
            u.id AS user_id,
            u.npub,
            u.is_head_tech_admin,
            u.deactivated_at,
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

    let items = result.map_err(|e| {
        error!(error = ?e, "[TECH_ADMIN] DB error fetching tech admin roster");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(items))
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
) -> Result<HttpResponse, ApiError> {
    require_super_admin(&req)?;
    let npub = path.into_inner();

    let mut tx = pool.begin().await.map_err(|e| {
        error!(error = ?e, "[TECH_ADMIN] DB error starting set-head transaction");
        ApiError::Db(e)
    })?;

    sqlx::query!("UPDATE users SET is_head_tech_admin = false WHERE is_head_tech_admin = true")
        .execute(&mut *tx)
        .await
        .map_err(|e| {
            error!(error = ?e, "[TECH_ADMIN] DB error unsetting current head");
            ApiError::Db(e)
        })?;

    // `deactivated_at IS NULL`: handing Head status to an account that cannot log in would
    // recreate the zero-effective-Heads state this transaction exists to prevent.
    let updated = sqlx::query!(
        "UPDATE users SET is_head_tech_admin = true
         WHERE npub = $1 AND is_tech_admin = true AND approval_status = 'approved'
           AND deactivated_at IS NULL",
        npub
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| {
        error!(error = ?e, "[TECH_ADMIN] DB error setting new head");
        ApiError::Db(e)
    })?;

    if updated.rows_affected() == 0 {
        // Roll back — otherwise we'd commit a state with zero Heads.
        let _ = tx.rollback().await;
        return Err(ApiError::NotFound(
            "Target is not an active, approved tech admin".into(),
        ));
    }

    tx.commit().await.map_err(|e| {
        error!(error = ?e, "[TECH_ADMIN] DB error committing set-head");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok()
        .json(serde_json::json!({ "status": "ok", "message": "Head tech admin updated" })))
}
