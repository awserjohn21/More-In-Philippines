use actix_web::{web, HttpRequest, HttpResponse, Responder};
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::global_auth::claims_from_req;
use crate::components::errors::ApiError;
use crate::components::structs::auth::Claims;

/// GET /api/lawyers/badge
/// Returns the platform badge image for the authenticated lawyer.
/// Route is gated by `require_approved_lawyer_role` + `bearer_auth_middleware`.
/// Returns 404 if the badge has not been generated yet (approval pending or badge gen failed).
pub async fn get_lawyer_badge(
    claims: Claims,
    pool: web::Data<PgPool>,
) -> impl Responder {
    match sqlx::query!(
        "SELECT badge_image, issued_at, badge_version FROM lawyer_badges WHERE npub = $1",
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
