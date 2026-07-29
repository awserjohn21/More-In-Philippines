//! Tech Admin authentication: Nostr challenge-response login only. Account creation is
//! invite-only via `POST /api/invites/redeem` (see `api::user_invites`) — self-registration
//! has been removed; the legacy `tech_admin_submissions`-based approval queue
//! (`tech_admin_onboarding.rs`) still exists to clear any pre-existing self-registered
//! `pending` rows, but no new ones can be created.
//!
//! Head status is granted only by the migration's manual seed `UPDATE` or by the
//! `set_head_tech_admin` endpoint — never automatically here.
//!
//! Tech Admin does not wire into the generic `POST /api/login/refresh` endpoint, mirroring
//! Super Admin: both rely on short-lived access tokens plus a silent nsec-based re-login on
//! the frontend rather than a refresh-token exchange.

use actix_web::{http::StatusCode, web, HttpResponse, Responder};
use tracing::{error, info, warn};

use crate::components::authentication::global_auth::{
    create_jwt_with_head, extract_jti, verify_signature,
};
use crate::components::enums::auth::TokenType;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::badge_issuance::attempt_account_badge_if_absent;
use crate::components::structs::auth::{ChallengeStore, VerifyLoginRequest};

use actix_web::cookie::{
    time::{Duration, OffsetDateTime},
    Cookie, SameSite,
};
use chrono::Utc;

fn error_response(status: StatusCode, error: &str, code: &str) -> HttpResponse {
    HttpResponse::build(status).json(serde_json::json!({
        "error": error,
        "code": code,
    }))
}

/// POST /api/login/verify_tech_admin — Nostr challenge-response login, gated on approval.
pub async fn verify_tech_admin_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> impl Responder {
    let mut challenges = store
        .challenges
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    let challenge = match challenges.remove(&form.npub) {
        Some(ch) => ch,
        None => {
            return error_response(
                StatusCode::UNAUTHORIZED,
                "No challenge found or expired",
                "CHALLENGE_NOT_FOUND",
            )
        }
    };
    drop(challenges);

    if form.event.content != challenge {
        return error_response(
            StatusCode::UNAUTHORIZED,
            "Challenge mismatch",
            "CHALLENGE_MISMATCH",
        );
    }

    if !verify_signature(&form.event, &form.signature) {
        log_event(
            pool.get_ref(),
            LogEventParams {
                category: "auth",
                event_type: "auth.login_failed",
                severity: "warning",
                actor_user_id: None,
                actor_npub: Some(&form.npub),
                actor_role: Some("tech_admin"),
                message: "Tech admin login failed: invalid signature",
                details: None,
            },
        )
        .await;
        return error_response(
            StatusCode::UNAUTHORIZED,
            "Invalid signature",
            "INVALID_SIGNATURE",
        );
    }

    let maybe_user = sqlx::query!(
        "SELECT id, npub, is_tech_admin, is_head_tech_admin, approval_status, deactivated_at
         FROM users WHERE npub = $1",
        form.npub
    )
    .fetch_optional(pool.get_ref())
    .await;

    let user = match maybe_user {
        Ok(Some(u)) if u.is_tech_admin => u,
        Ok(_) => {
            log_event(
                pool.get_ref(),
                LogEventParams {
                    category: "auth",
                    event_type: "auth.login_failed",
                    severity: "warning",
                    actor_user_id: None,
                    actor_npub: Some(&form.npub),
                    actor_role: Some("tech_admin"),
                    message: "Tech admin login failed: not a tech admin account",
                    details: None,
                },
            )
            .await;
            return error_response(StatusCode::FORBIDDEN, "Not a tech admin", "NOT_TECH_ADMIN");
        }
        Err(e) => {
            error!(error = ?e, "[TECH_ADMIN] DB error during login");
            return error_response(StatusCode::INTERNAL_SERVER_ERROR, "DB error", "DB_ERROR");
        }
    };

    if user.approval_status == "pending" {
        return HttpResponse::Ok().json(serde_json::json!({
            "status": "pending_approval",
            "message": "Your account is pending approval.",
            "npub": user.npub,
        }));
    }

    if user.approval_status == "rejected" {
        return error_response(StatusCode::FORBIDDEN, "Account rejected", "REJECTED");
    }

    // Deactivation is separate from `approval_status`: the application was approved, the
    // account simply had its access withdrawn afterwards. Logged, because a deactivated
    // account still attempting to sign in is worth seeing in the audit trail.
    if user.deactivated_at.is_some() {
        log_event(
            pool.get_ref(),
            LogEventParams {
                category: "auth",
                event_type: "auth.login_failed",
                severity: "warning",
                actor_user_id: Some(user.id),
                actor_npub: Some(&user.npub),
                actor_role: Some("tech_admin"),
                message: "Tech admin login failed: account deactivated",
                details: None,
            },
        )
        .await;
        return error_response(
            StatusCode::FORBIDDEN,
            "This account has been deactivated. Contact your administrator.",
            "ACCOUNT_DEACTIVATED",
        );
    }

    // Backfill: badges are normally issued at invite redemption
    // (`api::user_invites::redeem_invite`), but tech admins created before that
    // hook existed have no badge and no other path to ever get one — their
    // invite has already been redeemed. `_if_absent` is a no-op once a badge
    // exists, so this is safe on every login (mirrors the same lazy pattern
    // already used for super_admin in `super_admin_auth.rs`).
    attempt_account_badge_if_absent(pool.get_ref(), &user.npub, "tech_admin").await;

    let access_token = match create_jwt_with_head(
        user.npub.clone(),
        user.id,
        "tech_admin".to_string(),
        TokenType::Access,
        user.is_head_tech_admin,
    ) {
        Ok(t) => t,
        Err(_) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to create access token",
                "TOKEN_CREATION_FAILED",
            )
        }
    };

    let refresh_token = match create_jwt_with_head(
        user.npub.clone(),
        user.id,
        "tech_admin".to_string(),
        TokenType::Refresh,
        user.is_head_tech_admin,
    ) {
        Ok(t) => t,
        Err(_) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to create refresh token",
                "REFRESH_TOKEN_CREATION_FAILED",
            )
        }
    };

    let jti = match extract_jti(&refresh_token).await {
        Some(j) => j,
        None => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to extract JTI",
                "REFRESH_TOKEN_JTI_FAILED",
            )
        }
    };

    let refresh_cookie = Cookie::build("refresh_token_tech_admin", refresh_token.clone())
        .path("/")
        .http_only(true)
        .same_site(SameSite::None)
        .secure(true)
        .expires(OffsetDateTime::now_utc() + Duration::days(30))
        .finish();

    let expiration = Utc::now() + chrono::Duration::days(30);
    let created_at = Utc::now();

    if let Err(e) = sqlx::query!(
        "INSERT INTO refresh_tokens (user_id, token_hash, created_at, expires_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id)
         DO UPDATE SET token_hash = EXCLUDED.token_hash, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at",
        user.id as i64,
        jti,
        created_at,
        expiration
    )
    .execute(pool.get_ref())
    .await
    {
        warn!(error = ?e, user_id = user.id, "[TECH_ADMIN] failed to store refresh token");
        return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Failed to store refresh token", "REFRESH_TOKEN_STORE_FAILED");
    }

    info!(
        user_id = user.id,
        is_head = user.is_head_tech_admin,
        "[TECH_ADMIN] login successful"
    );

    HttpResponse::Ok()
        .cookie(refresh_cookie)
        .json(serde_json::json!({
            "status": "ok",
            "message": "Tech admin login successful",
            "npub": user.npub,
            "token": access_token,
            "is_head_tech_admin": user.is_head_tech_admin,
        }))
}
