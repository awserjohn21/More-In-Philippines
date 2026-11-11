//! Tells the phone whether a lawyer is approved yet. It goes wrong as a lawyer stuck on the
//! waiting screen, or a removed lawyer let in as approved. This runs when the phone checks a
//! lawyer's approval at launch, after sign-in, and while it waits for a review.

use actix_web::{web, HttpResponse};
use sqlx::PgPool;
use tracing::error;

use crate::components::errors::ApiError;
use crate::components::structs::auth::Claims;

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
///
/// Only a lawyer's own status is passed on; any other account reads "rejected". A removed lawyer
/// who signs in on the phone again is re-created as a client, and the phone would otherwise read
/// that client as an approved lawyer. An npub with no account stays a 404.
pub async fn get_approval_status(
    pool: web::Data<PgPool>,
    query: web::Query<ApprovalStatusQuery>,
) -> Result<HttpResponse, ApiError> {
    match sqlx::query!(
        "SELECT u.role, aa.approval_status AS \"approval_status!\"
         FROM users u JOIN account_approval aa ON aa.user_id = u.id WHERE u.npub = $1",
        query.npub
    )
    .fetch_optional(pool.get_ref())
    .await
    {
        Ok(Some(row)) => Ok(HttpResponse::Ok().json(serde_json::json!({
            "approval_status": public_approval_status(&row.role, &row.approval_status),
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
    claims: Claims,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    match sqlx::query!(
        "SELECT approval_status AS \"approval_status!\", rejection_feedback
         FROM account_approval WHERE user_id = $1",
        claims.user_id
    )
    .fetch_optional(pool.get_ref())
    .await
    {
        Ok(Some(row)) => {
            // Only a rejection asks for changes; a later decision leaves the old parts in place.
            let resubmit_parts: Option<Vec<String>> = if row.approval_status == "rejected" {
                sqlx::query_scalar(
                    "SELECT rejection_parts FROM lawyer_approval_requests WHERE user_id = $1",
                )
                .bind(claims.user_id)
                .fetch_optional(pool.get_ref())
                .await
                .map_err(|e| {
                    error!(error = ?e, user_id = claims.user_id, "DB error fetching the parts to change");
                    ApiError::Db(e)
                })?
            } else {
                None
            };
            Ok(HttpResponse::Ok().json(serde_json::json!({
                "approval_status": row.approval_status,
                "rejection_feedback": row.rejection_feedback,
                "resubmit_parts": resubmit_parts,
            })))
        }
        Ok(None) => Err(ApiError::NotFound("User not found".into())),
        Err(e) => {
            error!(error = ?e, user_id = claims.user_id, "DB error fetching own approval status");
            Err(ApiError::Db(e))
        }
    }
}

/// What the public check says for an account. Anyone who is not a lawyer reads "rejected": the
/// view's 'approved' default for clients made a deleted lawyer, re-created as a client by the
/// phone's next sign-in, read as approved and unlocked the phone as a verified lawyer.
fn public_approval_status<'a>(role: &str, approval: &'a str) -> &'a str {
    if role == "lawyer" {
        approval
    } else {
        "rejected"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_non_lawyer_reads_rejected() {
        for role in ["client", "host", "guest", "paralegal"] {
            assert_eq!(
                public_approval_status(role, "approved"),
                "rejected",
                "{role}"
            );
        }
    }

    #[test]
    fn a_lawyer_reads_its_own_status() {
        for status in ["pending", "approved", "rejected"] {
            assert_eq!(public_approval_status("lawyer", status), status);
        }
    }
}
