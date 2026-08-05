//! Tech Admin authentication: Nostr challenge-response login only. Account creation is
//! invite-only via `POST /api/invites/redeem` (see `api::user_invites`) — self-registration
//! has been removed; the legacy `tech_admin_submissions`-based approval queue
//! (`tech_admin_onboarding.rs`) still exists to clear any pre-existing self-registered
//! `pending` rows, but no new ones can be created.
//!
//! Head status is granted only by the migration's manual seed `UPDATE` or by the
//! `set_head_tech_admin` endpoint — never automatically here.
//!
//! Tech Admin (like Super Admin and Paralegal) now refreshes through the generic
//! `POST /api/login/refresh` endpoint via its own `refresh_token_tech_admin` cookie, same as
//! lawyer/client. The frontend's silent nsec-based re-login remains as a fallback for sessions
//! with no stored nsec ever managing to hold a refresh cookie in the first place, but it is no
//! longer the only path to a fresh token.

use actix_web::{web, HttpResponse};

use crate::components::authentication::global_auth::verify_challenge;
use crate::components::authentication::unified_auth::{
    fetch_login_user, gate_and_issue_session, LoginStatus,
};
use crate::components::errors::ApiError;
use crate::components::structs::auth::{ChallengeStore, VerifyLoginRequest};

/// POST /api/login/verify_tech_admin — Nostr challenge-response login, gated on approval.
///
/// Thin wrapper over the shared login core (`unified_auth::gate_and_issue_session`); kept for
/// compatibility (Postman, bookmarks, and the frontend's silent re-auth, which already knows
/// its own role) rather than routing every Tech Admin through `/verify_unified`. Response
/// shape is byte-identical to the pre-refactor handler, including that a pending account's
/// response carries no `token` key at all (not even `null`).
pub async fn verify_tech_admin_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> Result<HttpResponse, ApiError> {
    verify_challenge(&store, &form).await?;

    // A missing npub and an existing non-tech-admin both need to land on NOT_TECH_ADMIN.
    // `gate_and_issue_session`'s own role check produces that for the latter case; only the
    // "no such row" case needs handling here, since there is no row to hand it.
    let user = match fetch_login_user(pool.get_ref(), &form.npub).await? {
        Some(u) => u,
        None => {
            return Err(ApiError::role_not_held(
                "NOT_TECH_ADMIN",
                "Not a tech admin",
            ))
        }
    };

    let grant = gate_and_issue_session(pool.get_ref(), &user, "tech_admin").await?;

    let body = match grant.status {
        LoginStatus::PendingApproval => serde_json::json!({
            "status": "pending_approval",
            "message": "Your account is pending approval.",
            "npub": user.npub,
        }),
        LoginStatus::Ok => serde_json::json!({
            "status": "ok",
            "message": "Tech admin login successful",
            "npub": user.npub,
            "token": grant.access_token,
            "is_head_tech_admin": grant.is_head_tech_admin,
            "approval_status": grant.approval_status,
        }),
        LoginStatus::Rejected => unreachable!(
            "gate_and_issue_session errors out on rejected staff before returning a grant"
        ),
    };

    let mut response = HttpResponse::Ok();
    if let Some(cookie) = grant.refresh_cookie {
        response.cookie(cookie);
    }

    Ok(response.json(body))
}
