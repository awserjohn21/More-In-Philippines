//! Self-service session endpoints: sign out everywhere and report a lost device.

use actix_web::cookie::time::{Duration, OffsetDateTime};
use actix_web::cookie::{Cookie, SameSite};
use actix_web::middleware::from_fn;
use actix_web::{web, HttpResponse};
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::global_auth::{
    bearer_auth_middleware, refresh_cookie_name_for_role,
};
use crate::components::errors::ApiError;
use crate::components::services::approval_cache::ApprovalCache;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::lawyer_revocation::{revoke_lawyer, RevocationActor};
use crate::components::services::lost_key;
use crate::components::structs::auth::Claims;

pub fn configure(cfg: &mut web::ServiceConfig) {
    // Resources, not a `/account` scope: a scope claims the whole prefix and would 404 the
    // other `/account/*` routes registered after it (badge, tour).
    cfg.service(
        web::resource("/account/sign_out_everywhere")
            .wrap(from_fn(bearer_auth_middleware))
            .route(web::post().to(sign_out_everywhere)),
    )
    .service(
        web::resource("/account/report_lost_device")
            .wrap(from_fn(bearer_auth_middleware))
            .route(web::post().to(report_lost_device)),
    );
}

/// 204 that expires the caller's refresh cookie, mirroring `logout_user`.
fn cleared_session(role: &str) -> HttpResponse {
    let end_cookie = Cookie::build(refresh_cookie_name_for_role(role), "")
        .path("/")
        .http_only(true)
        .same_site(SameSite::None)
        .secure(true)
        .max_age(Duration::seconds(0))
        .expires(OffsetDateTime::now_utc() - Duration::seconds(1))
        .finish();
    HttpResponse::NoContent()
        .insert_header(("Set-Cookie", format!("{end_cookie}; Partitioned")))
        .finish()
}

async fn delete_refresh_tokens(pool: &PgPool, user_id: i32) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM refresh_tokens WHERE user_id = $1")
        .bind(user_id as i64)
        .execute(pool)
        .await
        .map_err(|e| {
            error!(error = ?e, user_id, "DB error deleting refresh tokens");
            ApiError::Db(e)
        })?;
    Ok(())
}

/// POST /api/account/sign_out_everywhere
async fn sign_out_everywhere(
    claims: Claims,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    delete_refresh_tokens(pool.get_ref(), claims.user_id).await?;
    log_event(
        pool.get_ref(),
        LogEventParams {
            category: "auth",
            event_type: "auth.signed_out_everywhere",
            severity: "info",
            actor_user_id: Some(claims.user_id),
            actor_npub: Some(&claims.sub),
            actor_role: Some(&claims.role),
            message: "User signed out of all sessions",
            details: None,
        },
    )
    .await;
    Ok(cleared_session(&claims.role))
}

/// POST /api/account/report_lost_device
///
/// A verified lawyer is revoked (they re-verify on a new device) and a pending lost-key report
/// is opened for the Host and paralegals; everyone is signed out. The role is read from the DB,
/// not the token.
async fn report_lost_device(
    claims: Claims,
    pool: web::Data<PgPool>,
    cache: web::Data<ApprovalCache>,
) -> Result<HttpResponse, ApiError> {
    let role: Option<String> = sqlx::query_scalar("SELECT role FROM users WHERE id = $1")
        .bind(claims.user_id)
        .fetch_optional(pool.get_ref())
        .await
        .map_err(|e| {
            error!(error = ?e, "DB error loading role for lost-device report");
            ApiError::Db(e)
        })?;
    let role = role.ok_or_else(|| ApiError::Forbidden("Not allowed".into()))?;

    let mut report_failed = None;
    if role == "lawyer" {
        let actor = RevocationActor {
            user_id: claims.user_id,
            npub: &claims.sub,
            role: &role,
        };
        // None just means they were not verified; sessions are still ended below.
        revoke_lawyer(
            pool.get_ref(),
            cache.get_ref(),
            claims.user_id,
            "lost_device",
            Some(actor),
            None,
            Some("lost_device"),
        )
        .await
        .map_err(|e| {
            error!(error = ?e, user_id = claims.user_id, "DB error revoking lawyer for lost device");
            ApiError::Db(e)
        })?;
        // Idempotent: a repeat report adds no row and notifies no one. A failure is raised
        // only after the sessions are gone; the caller can simply report again.
        if let Err(e) = lost_key::record_report(pool.get_ref(), claims.user_id).await {
            error!(error = ?e, user_id = claims.user_id, "DB error recording lost-key report");
            report_failed = Some(e);
        }
    }
    delete_refresh_tokens(pool.get_ref(), claims.user_id).await?;

    log_event(
        pool.get_ref(),
        LogEventParams {
            category: "auth",
            event_type: "auth.lost_device_reported",
            severity: "warning",
            actor_user_id: Some(claims.user_id),
            actor_npub: Some(&claims.sub),
            actor_role: Some(&role),
            message: "User reported a lost device",
            details: None,
        },
    )
    .await;
    match report_failed {
        Some(e) => Err(ApiError::Db(e)),
        None => Ok(cleared_session(&role)),
    }
}
