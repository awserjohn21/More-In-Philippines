use actix_web::{http::StatusCode, web, HttpMessage, HttpResponse};
use tracing::warn;

use crate::components::authentication::global_auth::{
    add_native_refresh_token, error_response, set_refresh_cookie, verify_challenge,
};
use crate::components::authentication::unified_auth::{fetch_login_user, gate_and_issue_session};
use crate::components::errors::ApiError;
use crate::components::structs::auth::{ChallengeStore, Claims, VerifyLoginRequest};
use crate::components::structs::roles::{is_host_role, HOST_ROLE};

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

    if !is_host_role(&claims.role) {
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

// `require_super_admin_or_paralegal` was removed: `/host/lawyers`, the old `/superadmin/screenings`,
// and the admin schedule-overview endpoint are now gated by the tab authorization matrix
// (`authentication::tab_guard::require_tab_lawyers` /
// `require_tab_schedule`), which is a strict superset check (super_admin + paralegal, bounded
// by the ceiling) rather than a hardcoded two-role list.

/// Verifies a Super Admin login request.
///
/// Same Nostr challenge flow as lawyer login, but checks `role = 'super_admin'`.
/// Super Admin accounts are seeded directly in the DB — no self-registration.
///
/// Thin wrapper over the shared login core (`unified_auth::gate_and_issue_session`); kept for
/// compatibility rather than routing every Super Admin through `/verify_unified`. Response
/// shape is byte-identical to the pre-refactor handler. A missing user and an existing
/// non-super-admin both collapse to the same `NotSuperAdmin` error, preserving today's
/// behavior of not distinguishing the two.
pub async fn verify_super_admin_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> Result<HttpResponse, ApiError> {
    verify_challenge(&store, &form).await?;

    let user = fetch_login_user(pool.get_ref(), &form.npub)
        .await?
        .filter(|u| is_host_role(&u.role))
        .ok_or(ApiError::NotSuperAdmin)?;

    let grant = gate_and_issue_session(pool.get_ref(), &user, HOST_ROLE).await?;

    let mut response = HttpResponse::Ok();
    let refresh_cookie = grant.refresh_cookie;
    if let Some(cookie) = &refresh_cookie {
        set_refresh_cookie(&mut response, cookie);
    }

    let mut body = serde_json::json!({
        "status": "ok",
        "message": "Super admin login successful",
        "npub": user.npub,
        "token": grant.access_token,
        "approval_status": grant.approval_status
    });
    add_native_refresh_token(&mut body, form.client, refresh_cookie.as_ref());
    Ok(response.json(body))
}
