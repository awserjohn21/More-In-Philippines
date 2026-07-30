use actix_web::{web, HttpRequest, HttpResponse, Responder};
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::global_auth::claims_from_req;
use crate::components::errors::ApiError;

/// GET /api/account/badge
///
/// Returns the authenticated caller's OWN active platform badge, scoped strictly
/// to `claims.sub` (their npub). There is no request parameter naming whose badge
/// to fetch, so there is no IDOR surface (Security Plan §2.3 / ASVS V4). Works for
/// every authenticated role. Gated by `bearer_auth_middleware`.
/// Returns 404 (`NOT_FOUND`) if no active badge has been issued yet — the frontend
/// treats this as the expected "badge pending" state, not an error.
pub async fn get_account_badge(
    req: HttpRequest,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;

    match sqlx::query!(
        "SELECT badge_image, badge_type, issued_at, badge_version
         FROM account_badges
         WHERE npub = $1 AND revoked_at IS NULL",
        claims.sub
    )
    .fetch_optional(pool.get_ref())
    .await
    {
        Ok(Some(row)) => Ok(HttpResponse::Ok().json(serde_json::json!({
            "badge_image":   row.badge_image,
            "badge_type":    row.badge_type,
            "issued_at":     row.issued_at,
            "badge_version": row.badge_version,
        }))),
        Ok(None) => Err(ApiError::NotFound("Badge not yet issued".into())),
        Err(e) => {
            error!(error = ?e, npub = %claims.sub, "DB error fetching account badge");
            Err(ApiError::Db(e))
        }
    }
}

/// GET /api/lawyers/badge
///
/// Thin alias kept for the shipped lawyer UI during the transition to
/// `account_badges`. Reads the caller's active badge from the generalized table
/// (a lawyer's active badge is their `lawyer` badge). Route is gated by
/// `require_approved_lawyer_role` + `bearer_auth_middleware`.
/// Returns 404 if the badge has not been issued yet (approval pending or gen failed).
pub async fn get_lawyer_badge(
    req: HttpRequest,
    pool: web::Data<PgPool>,
) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return Err(ApiError::Unauthorized(e.to_string())),
    };

    match sqlx::query!(
        "SELECT badge_image, issued_at, badge_version
         FROM account_badges
         WHERE npub = $1 AND revoked_at IS NULL",
        claims.sub
    )
    .fetch_optional(pool.get_ref())
    .await
    {
        Ok(Some(row)) => Ok(HttpResponse::Ok().json(serde_json::json!({
            "badge_image":   row.badge_image,
            "issued_at":     row.issued_at,
            "badge_version": row.badge_version,
        }))),
        Ok(None) => Err(ApiError::NotFound("Badge not yet issued".into())),
        Err(e) => {
            error!(error = ?e, npub = %claims.sub, "DB error fetching badge");
            Err(ApiError::Db(e))
        }
    }
}
