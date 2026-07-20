use actix_web::{http::StatusCode, web, HttpResponse};
use actix_web::cookie::{Cookie, SameSite, time::{OffsetDateTime, Duration}};
use chrono::{Utc, Duration as ChronoDuration};
use tracing::{error, warn};


use crate::components::errors::ApiError;
use crate::components::structs::auth::{VerifyLoginRequest, ChallengeStore, UserInfo};
use crate::components::authentication::global_auth::{error_response, verify_challenge, issue_token, build_auth_cookies, verify_signature, create_jwt, extract_jti, claims_from_req};
use crate::components::enums::auth::TokenType;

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
        None => return Err(ApiError::Unauthorized("No challenge found or expired".into())),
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

    let access_token = create_jwt(user.npub.clone(), user.id, "super_admin".to_string(), TokenType::Access)
        .map_err(|e| {
            error!(error = ?e, user_id = user.id, "failed to create access token");
            ApiError::Internal("Failed to create access token".into())
        })?;

    let refresh_token = create_jwt(user.npub.clone(), user.id, "super_admin".to_string(), TokenType::Refresh)
        .map_err(|e| {
            error!(error = ?e, user_id = user.id, "failed to create refresh token");
            ApiError::Internal("Failed to create refresh token".into())
        })?;

    let jti = match extract_jti(&refresh_token).await {
        Some(j) => j,
        None => {
            error!(user_id = user.id, "failed to extract jti from refresh token");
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

/// `middleware::from_fn` guard for scopes that a Paralegal must also reach: org-wide lawyer
/// vetting (`/superadmin/lawyers`, including affidavit review) and certificate-of-indigency
/// screening (`/superadmin/screenings`), plus the read-only admin schedule-overview endpoint.
///
/// This is the actual authorization boundary for those scopes -- the Host-editable tab
/// matrix (`persona_tab_permissions`) only controls sidebar *visibility* and never grants
/// data access by itself. Same wrap ordering as `require_super_admin_role`: register this
/// guard above `bearer_auth_middleware` so auth runs first and populates `Claims`.
pub async fn require_super_admin_or_paralegal(
    req: actix_web::dev::ServiceRequest,
    next: actix_web::middleware::Next<impl actix_web::body::MessageBody + 'static>,
) -> Result<actix_web::dev::ServiceResponse<actix_web::body::BoxBody>, actix_web::Error> {
    let claims = claims_from_req(req.request());

    if claims.role != "super_admin" && claims.role != "paralegal" {
        warn!(user_id = claims.user_id, role = %claims.role, "[AUTH] super admin/paralegal access denied");
        let resp = HttpResponse::Forbidden().json(serde_json::json!({
            "error": "Super admin or paralegal access required",
            "code": "FORBIDDEN"
        }));
        return Ok(req.into_response(resp).map_into_boxed_body());
    }

    next.call(req).await.map(|res| res.map_into_boxed_body())
}

/// Verifies a Super Admin login request.
///
/// Same Nostr challenge flow as lawyer login, but checks `is_super_admin = true`.
/// Super Admin accounts are seeded directly in the DB — no self-registration.
pub async fn verify_super_admin_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> HttpResponse {
    if let Err(err_response) = verify_challenge(&store, &form).await {return err_response;}

    let maybe_user = sqlx::query_as!(
        UserInfo,
        "SELECT id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url FROM users WHERE npub = $1",
        form.npub
    )
    .fetch_optional(pool.get_ref())
    .await;

    let user = match maybe_user {
        Ok(Some(u)) => u,
        Ok(None) => return error_response(
            StatusCode::FORBIDDEN, 
            "Not a super admin",
            "NOT_SUPER_ADMIN"
        ),
        Err(e) => {
            eprintln!("DB error: {:?}", e);
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR, 
                "DB error", 
                "DB_ERROR"
            );
        }
    };

    if !user.is_super_admin {
            return error_response(
                StatusCode::FORBIDDEN,
                "Not a super admin",
                "NOT_SUPER_ADMIN"
            );
    }

    // TOKENS
    let (access_token_str, refresh_token_str) = match  issue_token(&pool, &user, "super_admin").await{
        Ok(tokens) => tokens,
        Err(err_response) => return err_response,
    };

    // COOKIES
    let (access_cookie, refresh_cookie) = build_auth_cookies(
        access_token_str.clone(),
        refresh_token_str,
        "refresh_token_super_admin"
    );

    HttpResponse::Ok()
        .cookie(access_cookie)
        .cookie(refresh_cookie)
        .json(serde_json::json!({
            "status": "ok",
            "message": "Super admin login successful",
            "npub": user.npub,
            "token": access_token_str
        }))
}

