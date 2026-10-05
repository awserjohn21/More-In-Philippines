//! Guided-tour state for the authenticated caller. Self-scoped by JWT; no IDOR surface.
//!
//! The role comes from the `users` row via `resolve_role`, never from `claims.role`:
//! `/login/verify_lawyer` issues a lawyer-role token to accounts whose `role` is not `lawyer`,
//! so the claim would show the wrong tour and record it against the wrong role.
//!
//! Runtime `sqlx::query*` rather than the macros, matching `host_branding`, so a new column
//! does not force a `.sqlx/` regeneration on every branch that builds this.

use actix_web::{web, HttpRequest, HttpResponse};
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::global_auth::claims_from_req;
use crate::components::authentication::unified_auth::{fetch_login_user, resolve_role};
use crate::components::errors::ApiError;

/// Roles with a tour. `super_admin` is excluded — seeded accounts, audience of one.
const TOURED_ROLES: &[&str] = &["client", "lawyer", "paralegal"];

/// `(role, approval_status, tours already seen)` — all from the row, none from the token.
async fn caller_role_and_seen(
    pool: &PgPool,
    npub: &str,
) -> Result<(&'static str, String, Vec<String>), ApiError> {
    let user = fetch_login_user(pool, npub)
        .await?
        .ok_or_else(|| ApiError::user_not_found("Account not found"))?;

    let seen: Vec<String> = sqlx::query_scalar("SELECT tours_completed FROM users WHERE id = $1")
        .bind(user.id)
        .fetch_one(pool)
        .await
        .map_err(|e| {
            error!(error = ?e, "[TOUR] failed to read tours_completed");
            ApiError::Db(e)
        })?;

    Ok((resolve_role(&user), user.approval_status, seen))
}

/// GET /api/account/tour — `{ "tour": "client" | "lawyer" | "paralegal" | null }`.
/// `null` means nothing to show.
pub async fn get_account_tour(
    req: HttpRequest,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req)?;
    let (role, approval_status, seen) = caller_role_and_seen(pool.get_ref(), &claims.sub).await?;

    // A lawyer still pending or rejected lands on /profile to watch their status; touring them
    // round a dashboard they cannot use yet is noise. They get it after approval instead.
    let withheld = role == "lawyer" && approval_status != "approved";
    let pending = TOURED_ROLES.contains(&role) && !withheld && !seen.iter().any(|s| s == role);

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "tour": if pending { Some(role) } else { None },
    })))
}

/// POST /api/account/tour/complete — idempotent; finishing and dismissing both land here.
pub async fn complete_account_tour(
    req: HttpRequest,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req)?;
    let (role, _, _) = caller_role_and_seen(pool.get_ref(), &claims.sub).await?;

    if !TOURED_ROLES.contains(&role) {
        return Ok(HttpResponse::Ok().json(serde_json::json!({ "tour": null })));
    }

    sqlx::query(
        "UPDATE users SET tours_completed = tours_completed || $2
          WHERE npub = $1 AND NOT (tours_completed @> ARRAY[$2])",
    )
    .bind(&claims.sub)
    .bind(role)
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "[TOUR] failed to record completion");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "tour": null })))
}
