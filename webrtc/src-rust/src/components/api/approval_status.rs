use actix_web::{web, HttpRequest, HttpResponse};
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::global_auth::claims_from_req;
use crate::components::errors::ApiError;

#[derive(serde::Deserialize)]
pub struct ApprovalStatusQuery {
    pub npub: String,
}

/// GET /api/lawyers/approval-status?npub=<npub>
///
/// Public, npub-keyed, bare status only — no `rejection_feedback` here. Used for Vision
/// Drafter mobile polling, which authenticates by npub alone and has no bearer token to
/// present. `rejection_feedback` used to be returned from this same unauthenticated route;
/// an npub-keyed lookup that returns it is an existence + content oracle for arbitrary
/// npubs (the same anti-pattern `list_affidavit_submissions` in affidavit_screening.rs
/// explicitly rejects). See `get_my_approval_status` for the authenticated equivalent that
/// includes it.
pub async fn get_approval_status(
    pool: web::Data<PgPool>,
    query: web::Query<ApprovalStatusQuery>,
) -> Result<HttpResponse, ApiError> {
    match sqlx::query!(
        "SELECT approval_status FROM users WHERE npub = $1",
        query.npub
    )
    .fetch_optional(pool.get_ref())
    .await
    {
        Ok(Some(row)) => Ok(HttpResponse::Ok().json(serde_json::json!({
            "approval_status": row.approval_status,
        }))),
        Ok(None) => Err(ApiError::NotFound("User not found".into())),
        Err(e) => {
            error!(error = ?e, npub = %query.npub, "DB error fetching approval status");
            Err(ApiError::Db(e))
        }
    }
}

/// GET /api/lawyers/my-approval-status
///
/// Bearer-authed, self-scoped equivalent of `get_approval_status` that also returns
/// `rejection_feedback`. This removes no capability that didn't already exist: the same
/// feedback is already delivered over an authenticated channel today, in the login response
/// body (see `verify_lawyer_login` in `authentication/lawyer_auth.rs`) — it just wasn't
/// available to re-fetch later without logging in again.
pub async fn get_my_approval_status(
    req: HttpRequest,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;

    match sqlx::query!(
        "SELECT approval_status, rejection_feedback FROM users WHERE id = $1",
        claims.user_id
    )
    .fetch_optional(pool.get_ref())
    .await
    {
        Ok(Some(row)) => Ok(HttpResponse::Ok().json(serde_json::json!({
            "approval_status": row.approval_status,
            "rejection_feedback": row.rejection_feedback,
        }))),
        Ok(None) => Err(ApiError::NotFound("User not found".into())),
        Err(e) => {
            error!(error = ?e, user_id = claims.user_id, "DB error fetching own approval status");
            Err(ApiError::Db(e))
        }
    }
}
