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

use actix_web::{web, HttpResponse};
use tracing::{error, info, warn};

use crate::components::authentication::global_auth::{
    create_jwt_with_head, error_response, extract_jti, verify_signature,
};
use crate::components::enums::auth::TokenType;
use crate::components::errors::ApiError;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::structs::auth::{ChallengeStore, VerifyLoginRequest};

use actix_web::cookie::{
    time::{Duration, OffsetDateTime},
    Cookie, SameSite,
};
use chrono::Utc;

/// POST /api/login/verify_tech_admin — Nostr challenge-response login, gated on approval.
pub async fn verify_tech_admin_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> Result<HttpResponse, ApiError> {
    let mut challenges = store
        .challenges
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    let challenge = match challenges.remove(&form.npub) {
        Some(ch) => ch,
        None => return Err(ApiError::ChallengeNotFound("No challenge found or expired".into())),
    };
    drop(challenges);

    if form.event.content != challenge {
        return Err(ApiError::ChallengeMismatch("Challenge mismatch".into()));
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
        return Err(ApiError::InvalidSignature("Invalid signature".into()));
    }

    let maybe_user = sqlx::query!(
        "SELECT id, npub, is_tech_admin, is_head_tech_admin, approval_status
         FROM users WHERE npub = $1",
        form.npub
    )
    .fetch_optional(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "[TECH_ADMIN] DB error during login");
        ApiError::Db(e)
    })?;

    let user = match maybe_user {
        Some(u) if u.is_tech_admin => u,
        _ => {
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
            return Err(ApiError::Forbidden("Not a tech admin".into()));
        }
    };

    if user.approval_status == "pending" {
        return Ok(HttpResponse::Ok().json(serde_json::json!({
            "status": "pending_approval",
            "message": "Your account is pending approval.",
            "npub": user.npub,
        })));
    }

    if user.approval_status == "rejected" {
        return Err(ApiError::Forbidden("Account rejected".into()));
    }

    let access_token = create_jwt_with_head(
        user.npub.clone(),
        user.id,
        "tech_admin".to_string(),
        TokenType::Access,
        user.approval_status.clone(),
        user.is_head_tech_admin,
    )
    .map_err(|_| ApiError::Internal("Failed to create access token".into()))?;

    let refresh_token = create_jwt_with_head(
        user.npub.clone(),
        user.id,
        "tech_admin".to_string(),
        TokenType::Refresh,
        user.approval_status.clone(),
        user.is_head_tech_admin,
    )
    .map_err(|_| ApiError::Internal("Failed to create refresh token".into()))?;

    let jti = extract_jti(&refresh_token)
        .await
        .ok_or_else(|| ApiError::Internal("Failed to extract JTI".into()))?;

    let refresh_cookie = Cookie::build("refresh_token_tech_admin", refresh_token.clone())
        .path("/")
        .http_only(true)
        .same_site(SameSite::None)
        .secure(true)
        .expires(OffsetDateTime::now_utc() + Duration::days(30))
        .finish();

    let expiration = Utc::now() + chrono::Duration::days(30);
    let created_at = Utc::now();

    sqlx::query!(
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
    .map_err(|e| {
        warn!(error = ?e, user_id = user.id, "[TECH_ADMIN] failed to store refresh token");
        ApiError::Db(e)
    })?;

    info!(
        user_id = user.id,
        is_head = user.is_head_tech_admin,
        "[TECH_ADMIN] login successful"
    );

    Ok(HttpResponse::Ok()
        .cookie(refresh_cookie)
        .json(serde_json::json!({
            "status": "ok",
            "message": "Tech admin login successful",
            "npub": user.npub,
            "token": access_token,
            "is_head_tech_admin": user.is_head_tech_admin,
<<<<<<< HEAD
        })))
=======
            "approval_status": user.approval_status,
        }))
>>>>>>> origin/main
}
