//! Paralegal authentication: Nostr challenge-response login only. Paralegal accounts are never
//! self-registered -- they exist only via `POST /api/invites/redeem` (see `api::user_invites`),
//! so there is no signup handler here.

use actix_web::{web, HttpResponse};

use crate::components::authentication::global_auth::{
    add_native_refresh_token, set_refresh_cookie, verify_challenge,
};
use crate::components::authentication::unified_auth::{
    fetch_login_user, gate_and_issue_session, LoginStatus,
};
use crate::components::errors::ApiError;
use crate::components::structs::auth::{ChallengeStore, VerifyLoginRequest};

/// POST /api/login/verify_paralegal — Nostr challenge-response login, gated on approval.
///
/// Thin wrapper over the shared login core (`unified_auth::gate_and_issue_session`); kept for
/// compatibility (Postman, bookmarks, and the frontend's silent re-auth, which already knows
/// its own role) rather than routing every Paralegal through `/verify_unified`. Response shape
/// is byte-identical to the pre-refactor handler, including that a pending account's response
/// carries no `token` key at all (not even `null`).
pub async fn verify_paralegal_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> Result<HttpResponse, ApiError> {
    verify_challenge(&store, &form).await?;

    // A missing npub and an existing non-paralegal both need to land on NOT_PARALEGAL.
    // `gate_and_issue_session`'s own role check produces that for the latter case; only the
    // "no such row" case needs handling here, since there is no row to hand it.
    let user = match fetch_login_user(pool.get_ref(), &form.npub).await? {
        Some(u) => u,
        None => return Err(ApiError::role_not_held("NOT_PARALEGAL", "Not a paralegal")),
    };

    let grant = gate_and_issue_session(pool.get_ref(), &user, "paralegal").await?;

    let mut body = match grant.status {
        LoginStatus::PendingApproval => serde_json::json!({
            "status": "pending_approval",
            "message": "Your account is pending approval.",
            "npub": user.npub,
        }),
        LoginStatus::Ok => serde_json::json!({
            "status": "ok",
            "message": "Paralegal login successful",
            "npub": user.npub,
            "token": grant.access_token,
            "approval_status": grant.approval_status,
        }),
        LoginStatus::Rejected => unreachable!(
            "gate_and_issue_session errors out on rejected staff before returning a grant"
        ),
    };

    add_native_refresh_token(&mut body, form.client, grant.refresh_cookie.as_ref());

    let mut response = HttpResponse::Ok();
    if let Some(cookie) = grant.refresh_cookie {
        set_refresh_cookie(&mut response, &cookie);
    }

    Ok(response.json(body))
}
