use actix_web::{http::StatusCode, web, HttpResponse};
use tracing::warn;

use crate::components::structs::auth::{VerifyLoginRequest, ChallengeStore, UserInfo};
use crate::components::authentication::global_auth::{error_response, verify_challenge, issue_token, build_auth_cookies, claims_from_req};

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

