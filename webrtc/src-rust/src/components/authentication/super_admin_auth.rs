use actix_web::cookie::{
    time::{Duration, OffsetDateTime},
    Cookie, SameSite,
};
use actix_web::{web, HttpResponse};
use chrono::{Duration as ChronoDuration, Utc};
use tracing::{error, warn};

use crate::components::authentication::global_auth::{
    claims_from_req, create_jwt, extract_jti, verify_signature,
};
use crate::components::enums::auth::TokenType;
use crate::components::errors::ApiError;
use crate::components::services::account_lifecycle::ensure_account_active;
use crate::components::services::badge_issuance::attempt_account_badge_if_absent;
use crate::components::structs::auth::{ChallengeStore, UserInfo, VerifyLoginRequest};

/// Verifies a Super Admin login request.
///
/// Same Nostr challenge flow as lawyer login, but checks `is_super_admin = true`.
/// Super Admin accounts are seeded directly in the DB — no self-registration.
pub async fn verify_super_admin_login(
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
        None => {
            return Err(ApiError::Unauthorized(
                "No challenge found or expired".into(),
            ))
        }
    };
    drop(challenges);

    if form.event.content != challenge {
        return Err(ApiError::Unauthorized("Challenge mismatch".into()));
    }

    if !verify_signature(&form.event, &form.signature) {
        return Err(ApiError::Unauthorized("Invalid signature".into()));
    }

    let maybe_user = sqlx::query_as!(
        UserInfo,
        "SELECT id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url FROM users WHERE npub = $1",
        form.npub
    )
    .fetch_optional(pool.get_ref())
    .await;

    let user = match maybe_user {
        Ok(Some(u)) => u,
        Ok(None) => return Err(ApiError::Forbidden("Not a super admin".into())),
        Err(e) => return Err(ApiError::Db(e)),
    };

    if !user.is_super_admin {
        return Err(ApiError::Forbidden("Not a super admin".into()));
    }

    // A deactivated account keeps its row and its history but must not receive tokens.
    ensure_account_active(pool.get_ref(), user.id).await?;

    // Lazy badge issuance: seeded Super Admin accounts have no application-level
    // creation event, so they are badged on first authenticated login. Issue-once
    // (never re-issue on subsequent logins); best-effort and non-fatal.
    attempt_account_badge_if_absent(pool.get_ref(), &user.npub, "super_admin").await;

    let access_token = create_jwt(
        user.npub.clone(),
        user.id,
        "super_admin".to_string(),
        TokenType::Access,
    )
    .map_err(|e| {
        error!(error = ?e, user_id = user.id, "failed to create access token");
        ApiError::Internal("Failed to create access token".into())
    })?;

    let refresh_token = create_jwt(
        user.npub.clone(),
        user.id,
        "super_admin".to_string(),
        TokenType::Refresh,
    )
    .map_err(|e| {
        error!(error = ?e, user_id = user.id, "failed to create refresh token");
        ApiError::Internal("Failed to create refresh token".into())
    })?;

    let jti = match extract_jti(&refresh_token).await {
        Some(j) => j,
        None => {
            error!(
                user_id = user.id,
                "failed to extract jti from refresh token"
            );
            return Err(ApiError::Internal("Failed to extract JTI".into()));
        }
    };

    let refresh_cookie = Cookie::build("refresh_token_super_admin", refresh_token.clone())
        .path("/")
        .http_only(true)
        .same_site(SameSite::None)
        .secure(true)
        .expires(OffsetDateTime::now_utc() + Duration::days(30))
        .finish();

    let expiration = Utc::now() + ChronoDuration::days(30);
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
    .map_err(ApiError::Db)?;

    Ok(HttpResponse::Ok()
        .cookie(refresh_cookie)
        .json(serde_json::json!({
            "status": "ok",
            "message": "Super admin login successful",
            "npub": user.npub,
            "token": access_token
        })))
}

/// `middleware::from_fn` guard for scopes that require the `super_admin` role.
///
/// Reads the `Claims` already inserted by `bearer_auth_middleware` — does NOT
/// decode the bearer token itself. Must be registered *before*
/// `bearer_auth_middleware` in `.wrap()` order, since actix runs middleware in
/// reverse of registration (last `.wrap()` = first to execute): `.wrap(from_fn(
/// require_super_admin_role)).wrap(from_fn(bearer_auth_middleware))` — bearer
/// auth executes first and populates `Claims`, then this reads them.
pub async fn require_super_admin_role(
    req: actix_web::dev::ServiceRequest,
    next: actix_web::middleware::Next<impl actix_web::body::MessageBody + 'static>,
) -> Result<actix_web::dev::ServiceResponse<actix_web::body::BoxBody>, actix_web::Error> {
    let claims = claims_from_req(req.request());

    if claims.role != "super_admin" {
        warn!(user_id = claims.user_id, role = %claims.role, "[AUTH] super admin access denied");
        let resp = HttpResponse::Forbidden().json(serde_json::json!({
            "error": "Super admin access required",
            "code": "FORBIDDEN"
        }));
        return Ok(req.into_response(resp).map_into_boxed_body());
    }

    next.call(req).await.map(|res| res.map_into_boxed_body())
}

// `require_super_admin_or_paralegal` was removed: `/superadmin/lawyers`, `/superadmin/screenings`,
// and the admin schedule-overview endpoint are now gated by the tab authorization matrix
// (`authentication::tab_guard::require_tab_lawyers` / `require_tab_certifications` /
// `require_tab_schedule`), which is a strict superset check (super_admin + paralegal + the
// newly-eligible tech_admin, bounded by the ceiling) rather than a hardcoded two-role list.
