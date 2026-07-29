use actix_web::{web, HttpRequest, HttpResponse};
use sqlx::PgPool;
use tracing::error;

use crate::components::api::aws::presign_document_key;
use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::errors::ApiError;
use crate::components::services::account_lifecycle::{check_removal_guards, hard_delete_account};
use crate::components::services::badge_issuance::attempt_account_badge;
use crate::components::services::nostr_badge::publish_lawyer_badge;
use crate::components::structs::auth::{PendingLawyerItem, ReviewLawyerRequest};

/// Returns the image URL for Super Admin display.
///
/// TEMPORARY — AWS S3 DISABLED:
/// While PostgreSQL placeholder mode is active, image keys are base64 data URLs
/// (start with "data:"). These are returned directly — presigning makes no sense for
/// inline data. When S3 is restored, keys will be plain S3 object paths and the else
/// branch handles them via presigned GET URL (10-min expiry). No other code needs to
/// change on S3 restore.
async fn resolve_image_key(key: &Option<String>) -> Option<String> {
    match key.as_deref() {
        Some(k) if k.starts_with("data:") => Some(k.to_string()),
        Some(k) if !k.is_empty() => presign_document_key(k).await.ok(),
        _ => None,
    }
}

/// GET /api/superadmin/lawyers — returns all lawyer accounts with their approval status.
///
/// Auth is enforced by `super_admin_auth_middleware` on the enclosing scope.
pub async fn list_pending(
    _req: HttpRequest,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let result = sqlx::query_as::<_, PendingLawyerItem>(
        "SELECT
            u.id AS user_id,
            u.npub,
            u.approval_status,
            u.rejection_feedback,
            u.reviewed_at,
            u.profile_pic_url,
            s.full_name,
            s.country,
            s.lawyer_registry_website,
            s.classification_label,
            s.classification_confidence,
            s.created_at,
            s.id AS submission_id,
            s.status AS submission_status,
            s.selfie_key,
            s.affidavit_key,
            s.id_card_key
         FROM users u
         LEFT JOIN LATERAL (
             SELECT id, full_name, country, lawyer_registry_website,
                    classification_label, classification_confidence,
                    created_at, status, selfie_key, affidavit_key, id_card_key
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

    let items = result.map_err(|e| {
        error!(error = ?e, "DB error fetching pending lawyers");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(items))
}

/// GET /api/superadmin/lawyers/{npub} — returns full detail for one lawyer including presigned image URLs.
pub async fn get_detail(
    _req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> Result<HttpResponse, ApiError> {
    let npub = path.into_inner();

    let result = sqlx::query_as::<_, PendingLawyerItem>(
        "SELECT
            u.id AS user_id,
            u.npub,
            u.approval_status,
            u.rejection_feedback,
            u.reviewed_at,
            u.profile_pic_url,
            s.full_name,
            s.country,
            s.lawyer_registry_website,
            s.classification_label,
            s.classification_confidence,
            s.created_at,
            s.id AS submission_id,
            s.status AS submission_status,
            s.selfie_key,
            s.affidavit_key,
            s.id_card_key
         FROM users u
         LEFT JOIN LATERAL (
             SELECT id, full_name, country, lawyer_registry_website,
                    classification_label, classification_confidence,
                    created_at, status, selfie_key, affidavit_key, id_card_key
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
        Ok(Some(item)) => {
            let id_card_url = resolve_image_key(&item.id_card_key).await;
            let affidavit_url = resolve_image_key(&item.affidavit_key).await;
            let selfie_url = resolve_image_key(&item.selfie_key).await;

            Ok(HttpResponse::Ok().json(serde_json::json!({
                "user_id": item.user_id,
                "npub": item.npub,
                "approval_status": item.approval_status,
                "rejection_feedback": item.rejection_feedback,
                "reviewed_at": item.reviewed_at,
                "full_name": item.full_name,
                "country": item.country,
                "lawyer_registry_website": item.lawyer_registry_website,
                "classification_label": item.classification_label,
                "classification_confidence": item.classification_confidence,
                "created_at": item.created_at,
                "submission_id": item.submission_id,
                "submission_status": item.submission_status,
                "profile_pic_url": item.profile_pic_url,
                "id_card_url": id_card_url,
                "affidavit_url": affidavit_url,
                "selfie_url": selfie_url,
            })))
        }
        Ok(None) => Err(ApiError::NotFound("User not found".into())),
        Err(e) => {
            error!(error = ?e, "DB error fetching lawyer detail");
            Err(ApiError::Db(e))
        }
    }
}

/// POST /api/superadmin/lawyers/{npub}/approve
pub async fn approve_lawyer(
    _req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> Result<HttpResponse, ApiError> {
    let npub = path.into_inner();

    let result = sqlx::query!(
        "UPDATE users SET approval_status = 'approved', reviewed_at = NOW() WHERE npub = $1",
        npub
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "DB error approving lawyer");
        ApiError::Db(e)
    })?;

    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound("User not found".into()));
    }

    // Issue the platform badge from this approval chokepoint (best-effort,
    // non-fatal). Both Super Admin and Paralegal approvals reach here, so both
    // issue the lawyer badge (the route's role guard is the gate).
    attempt_account_badge(pool.get_ref(), &npub, "lawyer").await;
    // Publish the Nostr layer server-side (Host-authored) and write back the
    // event id. Also best-effort — a relay/publish failure never fails approval.
    publish_lawyer_badge(pool.get_ref(), &npub).await;
    // Approval/rejection is surfaced to the lawyer via the existing
    // GET /api/lawyers/approval-status polling. The former Nostr NIP-04
    // DM notification was removed with the relay-based chat.
    Ok(HttpResponse::Ok().json(serde_json::json!({
        "status": "ok",
        "message": "Lawyer approved"
    })))
}

/// DELETE /api/superadmin/lawyers/{npub}/delete
///
/// **Super-Admin-only, enforced inline here rather than by the scope.** The enclosing
/// `/superadmin/lawyers` scope is wrapped in `require_tab_lawyers`, and `paralegal` sits inside
/// the `lawyers` eligibility ceiling — so the scope guard alone would let a paralegal delete
/// lawyer accounts. That was latent-harmless while this endpoint was broken by the missing FK
/// actions; repairing it in migration 022 makes the gap live, so deletion is narrowed to
/// super_admin explicitly. Paralegals keep the rest of the tab (listing, detail, approve,
/// reject) — firm-wide vetting is their job; erasing accounts is not.
///
/// Delegates to `account_lifecycle::hard_delete_account`, which refuses (409
/// `ACCOUNT_HAS_HISTORY`) when the lawyer filed or was assigned support tickets, and otherwise
/// lets migration 022's cascades remove everything the account owns. The previous version
/// hand-deleted the `rooms` row and asserted every other FK was already CASCADE or SET NULL;
/// that was true when written but stopped being true once migrations 007–013 landed the
/// `NO ACTION` FKs, at which point this handler became just as broken as `delete_tech_admin`.
pub async fn delete_lawyer(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> Result<HttpResponse, ApiError> {
    let claims = check_auth_bearer(&req)?;
    if claims.role != "super_admin" {
        return Err(ApiError::Forbidden(
            "Super admin access required to delete an account".into(),
        ));
    }
    let npub = path.into_inner();

    let row = sqlx::query!(
        "SELECT id FROM users WHERE npub = $1 AND is_lawyer = true",
        npub
    )
    .fetch_optional(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "DB error looking up lawyer");
        ApiError::Db(e)
    })?
    .ok_or_else(|| ApiError::NotFound("User not found".into()))?;

    // Lawyers have no Head concept, so this only ever exercises the self-removal half of the
    // shared guard -- `target_is_head: false` keeps this call site consistent with the other
    // two removal paths rather than duplicating the self-check inline.
    check_removal_guards(row.id, claims.user_id, false)?;

    hard_delete_account(pool.get_ref(), row.id, &npub, &claims).await?;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })))
}

/// POST /api/superadmin/lawyers/{npub}/reject
pub async fn reject_lawyer(
    _req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
    body: web::Json<ReviewLawyerRequest>,
) -> Result<HttpResponse, ApiError> {
    let npub = path.into_inner();
    let feedback = body.feedback.as_deref().unwrap_or("");

    let result = sqlx::query!(
        "UPDATE users SET approval_status = 'rejected', rejection_feedback = $2, reviewed_at = NOW() WHERE npub = $1",
        npub,
        feedback
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "DB error rejecting lawyer");
        ApiError::Db(e)
    })?;

    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound("User not found".into()));
    }

    // Rejection (with feedback) is surfaced via GET /api/lawyers/approval-status
    // polling. The former Nostr NIP-04 DM notification was removed with the
    // relay-based chat.
    Ok(HttpResponse::Ok().json(serde_json::json!({
        "status": "ok",
        "message": "Lawyer rejected"
    })))
}
