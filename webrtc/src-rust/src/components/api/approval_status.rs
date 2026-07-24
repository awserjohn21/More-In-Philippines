use actix_web::{web, HttpResponse};
use sqlx::PgPool;
use tracing::error;

use crate::components::errors::ApiError;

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
) -> Result<HttpResponse, ApiError> {
    match sqlx::query!(
        "SELECT approval_status, rejection_feedback FROM users WHERE npub = $1",
        query.npub
    )
    .fetch_optional(pool.get_ref())
    .await
    {
        Ok(Some(row)) => Ok(HttpResponse::Ok().json(serde_json::json!({
            "approval_status":    row.approval_status,
            "rejection_feedback": row.rejection_feedback,
        }))),
        Ok(None) => Err(ApiError::NotFound("User not found".into())),
        Err(e) => {
            error!(error = ?e, npub = %query.npub, "DB error fetching approval status");
            Err(ApiError::Db(e))
        }
    }
}
