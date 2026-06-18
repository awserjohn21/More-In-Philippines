use actix_web::{web, HttpResponse, Responder};
use sqlx::PgPool;

#[derive(serde::Deserialize)]
pub struct ApprovalStatusQuery {
    pub npub: String,
}

/// This endpoint 
/// GET /api/lawyers/approval-status?npub=<npub>
/// No auth required — approval status is not sensitive (npub is a public key).
/// Returns the current approval state for MIL - Offline mobile polling.
pub async fn get_approval_status(
    pool: web::Data<PgPool>,
    query: web::Query<ApprovalStatusQuery>,
) -> impl Responder {
    match sqlx::query!(
        "SELECT approval_status, rejection_feedback FROM users WHERE npub = $1",
        query.npub
    )
    .fetch_optional(pool.get_ref())
    .await
    {
        Ok(Some(row)) => HttpResponse::Ok().json(serde_json::json!({
            "approval_status":    row.approval_status,
            "rejection_feedback": row.rejection_feedback,
        })),
        Ok(None) => HttpResponse::NotFound().json(serde_json::json!({
            "error": "User not found",
            "code": "NOT_FOUND"
        })),
        Err(e) => {
            eprintln!("DB error fetching approval status for {}: {:?}", query.npub, e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "DB error",
                "code": "DB_ERROR"
            }))
        }
    }
}