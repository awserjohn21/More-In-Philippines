use actix_web::{http::StatusCode, web, HttpMessage, HttpResponse};
use tracing::warn;

use crate::components::authentication::global_auth::{
    build_refresh_cookie, error_response, issue_token, verify_challenge,
};
use crate::components::errors::ApiError;
use crate::components::services::account_lifecycle::ensure_account_active;
use crate::components::services::badge_issuance::attempt_account_badge_if_absent;
use crate::components::structs::auth::{ChallengeStore, Claims, UserInfo, VerifyLoginRequest};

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
            let resp = error_response(
                StatusCode::UNAUTHORIZED,
                "Authentication required",
                "UNAUTHORIZED",
            );
            return Ok(req.into_response(resp).map_into_boxed_body());
        }
    };

    if claims.role != "super_admin" {
        warn!(user_id = claims.user_id, role = %claims.role, "[AUTH] super admin access denied");
        let resp = error_response(
            StatusCode::FORBIDDEN,
            "Super admin access required",
            "FORBIDDEN",
        );
        return Ok(req.into_response(resp).map_into_boxed_body());
    }

    next.call(req).await.map(|res| res.map_into_boxed_body())
}

// `require_super_admin_or_paralegal` was removed: `/superadmin/lawyers`, `/superadmin/screenings`,
// and the admin schedule-overview endpoint are now gated by the tab authorization matrix
// (`authentication::tab_guard::require_tab_lawyers` / `require_tab_certifications` /
// `require_tab_schedule`), which is a strict superset check (super_admin + paralegal + the
// newly-eligible tech_admin, bounded by the ceiling) rather than a hardcoded two-role list.

/// Verifies a Super Admin login request.
///
/// Same Nostr challenge flow as lawyer login, but checks `is_super_admin = true`.
/// Super Admin accounts are seeded directly in the DB — no self-registration.
pub async fn verify_super_admin_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> Result<HttpResponse, ApiError> {
    verify_challenge(&store, &form).await?;

    let user = sqlx::query_as!(
        UserInfo,
        "SELECT id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url FROM users WHERE npub = $1",
        form.npub
    )
    .fetch_optional(pool.get_ref())
    .await?
    .ok_or(ApiError::NotSuperAdmin)?;

    if !user.is_super_admin {
        return Err(ApiError::NotSuperAdmin);
    }

    // A deactivated account keeps its row and its history but must not receive tokens.
    ensure_account_active(pool.get_ref(), user.id).await?;

    // Lazy badge issuance: seeded Super Admin accounts have no application-level
    // creation event, so they are badged on first authenticated login. Issue-once
    // (never re-issue on subsequent logins); best-effort and non-fatal.
    attempt_account_badge_if_absent(pool.get_ref(), &user.npub, "super_admin").await;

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
            "token": access_token_str,
            "approval_status": user.approval_status
        })))
}
