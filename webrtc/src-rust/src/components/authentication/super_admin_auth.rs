use actix_web::{web, HttpRequest, HttpResponse, HttpMessage};
use tracing::{error, warn};

use crate::components::errors::ApiError;
use crate::components::structs::auth::{VerifyLoginRequest, ChallengeStore, Claims, UserInfo};
use crate::components::authentication::global_auth::{
    error_response, verify_challenge, issue_token, build_refresh_cookie, claims_from_req, AuthError
};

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
    let maybe_claims = req.extensions().get::<Claims>().cloned();
    let claims = match maybe_claims {
        Some(c) => c,
        None => {
            let resp = HttpResponse::Unauthorized().json(serde_json::json!({
                "error": "Authentication required",
                "code": "UNAUTHORIZED"
            }));
            return Ok(req.into_response(resp).map_into_boxed_body());
        }
    };
    let maybe_claims = req.extensions().get::<Claims>().cloned();
    let claims = match maybe_claims {
        Some(c) => c,
        None => {
            let resp = HttpResponse::Unauthorized().json(serde_json::json!({
                "error": "Authentication required",
                "code": "UNAUTHORIZED"
            }));
            return Ok(req.into_response(resp).map_into_boxed_body());
        }
    };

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
) -> Result<HttpResponse, AuthError> {
    verify_challenge(&store, &form).await?;

    let user = sqlx::query_as!(
        UserInfo,
        "SELECT id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url FROM users WHERE npub = $1",
        form.npub
    )
    .fetch_optional(pool.get_ref())
    .await?
    .ok_or(AuthError::NotSuperAdmin)?;

    if !user.is_super_admin {
            return Err(AuthError::NotSuperAdmin);
    }

    // TOKENS
    let (access_token_str, refresh_token_str) = issue_token(&pool, &user, "super_admin").await?;

    // COOKIE
    let refresh_cookie = build_refresh_cookie(refresh_token_str, "refresh_token_super_admin");

    Ok(HttpResponse::Ok()
        .cookie(refresh_cookie)
        .json(serde_json::json!({
            "status": "ok",
            "message": "Super admin login successful",
            "npub": user.npub,
            "token": access_token_str
        })))
}


/// Verifies a Super Admin login request.
///
/// Same Nostr challenge flow as lawyer login, but checks `is_super_admin = true`.
/// Super Admin accounts are seeded directly in the DB — no self-registration.
pub async fn verify_super_admin_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> Result<HttpResponse, AuthError> {
    verify_challenge(&store, &form).await?;

    let user = sqlx::query_as!(
        UserInfo,
        "SELECT id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url FROM users WHERE npub = $1",
        form.npub
    )
    .fetch_optional(pool.get_ref())
    .await?
    .ok_or(AuthError::NotSuperAdmin)?;

    if !user.is_super_admin {
            return Err(AuthError::NotSuperAdmin);
    }

    // TOKENS
    let (access_token_str, refresh_token_str) = issue_token(&pool, &user, "super_admin").await?;

    // COOKIE
    let refresh_cookie = build_refresh_cookie(refresh_token_str, "refresh_token_super_admin");

    Ok(HttpResponse::Ok()
        .cookie(refresh_cookie)
        .json(serde_json::json!({
            "status": "ok",
            "message": "Super admin login successful",
            "npub": user.npub,
            "token": access_token_str
        })))
}

