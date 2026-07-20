use actix_web::{web, HttpRequest, HttpResponse, Responder};
use sqlx::PgPool;

use crate::components::authentication::global_auth::claims_from_req;

/// GET /api/lawyers/badge
/// Returns the platform badge image for the authenticated lawyer.
/// Route is gated by `require_lawyer_role` + `bearer_auth_middleware`.
/// Returns 404 if the badge has not been generated yet (approval pending or badge gen failed).
pub async fn get_lawyer_badge(
    req: HttpRequest,
    pool: web::Data<PgPool>,
) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };

    match sqlx::query!(
        "SELECT badge_image, issued_at, badge_version FROM lawyer_badges WHERE npub = $1",
        claims.sub
    )
    .fetch_optional(pool.get_ref())
    .await
    {
        Ok(Some(row)) => HttpResponse::Ok().json(serde_json::json!({
            "badge_image":   row.badge_image,
            "issued_at":     row.issued_at,
            "badge_version": row.badge_version,
        })),
        Ok(None) => HttpResponse::NotFound().json(serde_json::json!({
            "error": "Badge not yet issued",
            "code": "NOT_FOUND"
        })),
        Err(e) => {
            eprintln!("DB error fetching badge for {}: {:?}", claims.sub, e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "DB error",
                "code": "DB_ERROR"
            }))
        }
    }
}
