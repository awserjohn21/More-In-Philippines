//! Account administration for invite-created staff: roster, deactivate, reactivate, and
//! hard-delete. Paralegal is the only such persona left since the Tech Admin role and its
//! separate onboarding-queue tooling were removed (issue #272 / AD-100).
//!
//! Before this module existed, a paralegal could be invited but never removed or deactivated —
//! no roster, no route, nothing. `is_paralegal` appeared in the backend only in
//! `redeem_invite`'s INSERT. An offboarded paralegal kept firm-wide access to the
//! lawyer-vetting and certifications queues indefinitely, since their login gate
//! (`ensure_account_active`, wired at their login endpoint) had nothing that could ever set
//! `deactivated_at` for them.
//!
//! Mounted under `/api/superadmin/accounts`, guarded the same way as `/api/superadmin/invites`
//! (`require_super_admin_role` + `bearer_auth_middleware` on the scope) — `accounts` is
//! Super-Admin-only in the tab eligibility ceiling, and this is the same privilege-delegation
//! surface as invite creation.

use actix_web::{web, HttpRequest, HttpResponse};
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::errors::ApiError;
use crate::components::services::account_lifecycle::{
    check_removal_guards, deactivate_account, hard_delete_account, reactivate_account,
};
use crate::components::structs::account_admin::AccountRosterItem;
use crate::components::structs::auth::Claims;

/// An account targeted by a removal action, after the shared guard has passed.
struct RemovalTarget {
    user_id: i32,
    deactivated: bool,
}

/// Resolves the target and applies the guard shared by delete/deactivate/reactivate (see
/// `account_lifecycle::check_removal_guards` for what it is and why).
async fn resolve_removal_target(
    pool: &PgPool,
    npub: &str,
    claims: &Claims,
) -> Result<RemovalTarget, ApiError> {
    let row = sqlx::query!(
        "SELECT id, deactivated_at FROM users WHERE npub = $1 AND is_paralegal = true",
        npub
    )
    .fetch_optional(pool)
    .await
    .map_err(|e| {
        error!(error = ?e, "[ACCOUNT_ADMIN] DB error resolving removal target");
        ApiError::Db(e)
    })?
    .ok_or_else(|| ApiError::NotFound("Account not found".into()))?;

    check_removal_guards(row.id, claims.user_id)?;

    Ok(RemovalTarget {
        user_id: row.id,
        deactivated: row.deactivated_at.is_some(),
    })
}

/// GET /api/superadmin/accounts — every approved Paralegal.
pub async fn list_accounts(pool: web::Data<PgPool>) -> Result<HttpResponse, ApiError> {
    let result = sqlx::query_as::<_, AccountRosterItem>(
        "SELECT
            u.id AS user_id,
            u.npub,
            'paralegal' AS persona,
            u.deactivated_at,
            p.full_name,
            p.department
         FROM users u
         LEFT JOIN LATERAL (
             SELECT full_name, department
             FROM admin_persona_profiles
             WHERE user_id = u.id
             ORDER BY created_at DESC
             LIMIT 1
         ) p ON true
         WHERE u.is_paralegal = true AND u.approval_status = 'approved'
         ORDER BY u.id",
    )
    .fetch_all(pool.get_ref())
    .await;

    let items = result.map_err(|e| {
        error!(error = ?e, "[ACCOUNT_ADMIN] DB error fetching account roster");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(items))
}

/// POST /api/superadmin/accounts/{npub}/deactivate
///
/// Reversible: keeps every record intact and revokes the account's refresh token so the
/// session dies within the access-token TTL (see `account_lifecycle::deactivate_account`).
pub async fn deactivate_account_admin(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> Result<HttpResponse, ApiError> {
    let claims = check_auth_bearer(&req)?;
    let npub = path.into_inner();

    let target = resolve_removal_target(pool.get_ref(), &npub, &claims).await?;
    if target.deactivated {
        // Already deactivated -- report success rather than erroring on a double-click.
        return Ok(HttpResponse::Ok().json(serde_json::json!({
            "status": "ok",
            "message": "Account already deactivated"
        })));
    }

    deactivate_account(pool.get_ref(), target.user_id, &npub, &claims).await?;

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "status": "ok",
        "message": "Account deactivated"
    })))
}

/// POST /api/superadmin/accounts/{npub}/reactivate
pub async fn reactivate_account_admin(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> Result<HttpResponse, ApiError> {
    let claims = check_auth_bearer(&req)?;
    let npub = path.into_inner();

    let target = resolve_removal_target(pool.get_ref(), &npub, &claims).await?;
    reactivate_account(pool.get_ref(), target.user_id, &npub, &claims).await?;

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "status": "ok",
        "message": "Account reactivated"
    })))
}

/// DELETE /api/superadmin/accounts/{npub}
///
/// Permanent removal, refused (409 `ACCOUNT_HAS_HISTORY`) for any account that filed, was
/// assigned, escalated, or issued anything -- deactivate those instead.
pub async fn delete_account_admin(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> Result<HttpResponse, ApiError> {
    let claims = check_auth_bearer(&req)?;
    let npub = path.into_inner();

    let target = resolve_removal_target(pool.get_ref(), &npub, &claims).await?;
    hard_delete_account(pool.get_ref(), target.user_id, &npub, &claims).await?;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })))
}
