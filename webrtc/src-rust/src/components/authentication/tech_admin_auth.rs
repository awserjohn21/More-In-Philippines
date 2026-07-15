//! Tech Admin authentication: self-registration and Nostr challenge-response login.
//!
//! Unlike Super Admin (DB-seeded only, no self-registration gate), every self-registered
//! Tech Admin — including the very first one — lands in `approval_status = 'pending'` and
//! must be approved by the Super Admin or an existing Head Tech Admin before login succeeds.
//! Head status itself is granted only by the migration's manual seed `UPDATE` or by the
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
use crate::components::structs::auth::{ChallengeStore, VerifyLoginRequest};
use crate::components::structs::support_ticket::RegisterTechAdminRequest;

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

/// POST /api/tech_admin/signup — self-registration. Always lands `pending`; the caller must
/// already have generated an npub/nsec client-side (private keys never leave the browser).
pub async fn register_tech_admin(
    pool: web::Data<sqlx::PgPool>,
    form: web::Json<RegisterTechAdminRequest>,
) -> impl Responder {
    let mut tx = match pool.begin().await {
        Ok(t) => t,
        Err(e) => {
            error!(error = ?e, "[TECH_ADMIN] failed to start signup transaction");
            return error_response(StatusCode::INTERNAL_SERVER_ERROR, "DB error", "DB_ERROR");
        }
    };

    let user = match sqlx::query!(
        "INSERT INTO users (npub, is_tech_admin, approval_status)
         VALUES ($1, true, 'pending')
         ON CONFLICT (npub) DO UPDATE SET is_tech_admin = true
         RETURNING id, npub",
        form.npub
    )
    .fetch_one(&mut *tx)
    .await
    {
        Ok(u) => u,
        Err(e) => {
            error!(error = ?e, npub = %form.npub, "[TECH_ADMIN] signup insert failed");
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to register",
                "SIGNUP_FAILED",
            );
        }
    };

    if let Err(e) = sqlx::query!(
        "INSERT INTO tech_admin_submissions (tech_admin_id, id_card_key, selfie_key, full_name, department)
         VALUES ($1, $2, $3, $4, $5)",
        user.id,
        form.id_card_key,
        form.selfie_key.as_deref(),
        form.full_name,
        form.department.as_deref()
    )
    .execute(&mut *tx)
    .await
    {
        error!(error = ?e, user_id = user.id, "[TECH_ADMIN] submission insert failed");
        return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Failed to register", "SIGNUP_FAILED");
    }

    if let Err(e) = tx.commit().await {
        error!(error = ?e, user_id = user.id, "[TECH_ADMIN] signup commit failed");
        return error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Failed to register",
            "SIGNUP_FAILED",
        );
    }

    info!(user_id = user.id, npub = %user.npub, "[TECH_ADMIN] signup complete, pending approval");

    HttpResponse::Ok().json(serde_json::json!({
        "status": "pending_approval",
        "message": "Registered. Awaiting approval by the Super Admin or Head Tech Admin.",
        "npub": user.npub,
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
        return error_response(
            StatusCode::UNAUTHORIZED,
            "Invalid signature",
            "INVALID_SIGNATURE",
        );
    }

    let maybe_user = sqlx::query!(
        "SELECT id, npub, is_tech_admin, is_head_tech_admin, approval_status
         FROM users WHERE npub = $1",
        form.npub
    )
    .fetch_optional(pool.get_ref())
    .await;

    let user = match maybe_user {
        Ok(Some(u)) if u.is_tech_admin => u,
        Ok(_) => {
            return error_response(StatusCode::FORBIDDEN, "Not a tech admin", "NOT_TECH_ADMIN")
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
