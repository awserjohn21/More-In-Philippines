//! Runtime on/off toggle for the automated lawyer-cleanup worker (see
//! `services::lawyer_cleanup_worker`), so Super Admin can enable/disable it from the UI
//! without restarting the backend process. The worker loop always spawns at startup; this
//! flag is the sole gate on whether it actually sweeps on a given cycle, and defaults to
//! disabled (migration 038).

use actix_web::{web, HttpRequest, HttpResponse};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::errors::ApiError;
use crate::components::services::audit_log::{log_event, LogEventParams};

#[derive(Serialize)]
pub struct LawyerCleanupStatus {
    pub enabled: bool,
    pub updated_at: Option<DateTime<Utc>>,
    pub updated_by_user_id: Option<i32>,
}

#[derive(Deserialize)]
pub struct ToggleLawyerCleanupRequest {
    pub enabled: bool,
}

/// GET /api/superadmin/lawyer_cleanup/status — Super Admin only (enforced by the enclosing
/// scope's `require_super_admin_role` middleware).
pub async fn get_lawyer_cleanup_status(pool: web::Data<PgPool>) -> Result<HttpResponse, ApiError> {
    let row = sqlx::query!(
        "SELECT enabled, updated_at, updated_by_user_id
         FROM lawyer_cleanup_worker_config WHERE id = 1"
    )
    .fetch_optional(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "[LAWYER_CLEANUP_SETTINGS] failed to fetch status");
        ApiError::Db(e)
    })?;

    let status = match row {
        Some(r) => LawyerCleanupStatus {
            enabled: r.enabled,
            updated_at: Some(r.updated_at),
            updated_by_user_id: r.updated_by_user_id,
        },
        // No row yet (pre-migration or fresh DB missing the seed insert) -- fail closed.
        None => LawyerCleanupStatus {
            enabled: false,
            updated_at: None,
            updated_by_user_id: None,
        },
    };

    Ok(HttpResponse::Ok().json(status))
}

/// POST /api/superadmin/lawyer_cleanup/toggle — Super Admin only.
pub async fn toggle_lawyer_cleanup(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    body: web::Json<ToggleLawyerCleanupRequest>,
) -> Result<HttpResponse, ApiError> {
    let claims = check_auth_bearer(&req)?;

    sqlx::query!(
        "INSERT INTO lawyer_cleanup_worker_config (id, enabled, updated_by_user_id, updated_at)
         VALUES (1, $1, $2, NOW())
         ON CONFLICT (id) DO UPDATE
           SET enabled = $1, updated_by_user_id = $2, updated_at = NOW()",
        body.enabled,
        claims.user_id
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "[LAWYER_CLEANUP_SETTINGS] failed to update toggle");
        ApiError::Db(e)
    })?;

    log_event(
        pool.get_ref(),
        LogEventParams {
            category: "account_admin",
            event_type: "account_admin.lawyer_cleanup_toggled",
            severity: "info",
            actor_user_id: Some(claims.user_id),
            actor_npub: Some(&claims.sub),
            actor_role: Some(&claims.role),
            message: if body.enabled {
                "Automated lawyer cleanup enabled"
            } else {
                "Automated lawyer cleanup disabled"
            },
            details: Some(serde_json::json!({ "enabled": body.enabled })),
        },
    )
    .await;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok", "enabled": body.enabled })))
}
