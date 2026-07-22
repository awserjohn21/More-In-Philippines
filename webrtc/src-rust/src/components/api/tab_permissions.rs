//! Host-editable persona -> dashboard tab visibility matrix. UI-visibility only -- every
//! underlying data endpoint keeps its own independent role guard (see
//! `require_super_admin_or_paralegal` etc.), so this endpoint never grants access by itself.

use actix_web::{web, HttpRequest, HttpResponse, Responder};
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::structs::tab_permissions::{
    TabPermissionRow, UpdateTabPermissionsRequest, VALID_TAB_KEYS, VALID_TAB_ROLES,
};

fn error_response(status: actix_web::http::StatusCode, error: &str, code: &str) -> HttpResponse {
    HttpResponse::build(status).json(serde_json::json!({ "error": error, "code": code }))
}

/// GET /api/superadmin/tab_permissions — full matrix. Super Admin only.
pub async fn get_tab_permissions(pool: web::Data<PgPool>) -> impl Responder {
    let result = sqlx::query_as::<_, TabPermissionRow>(
        "SELECT role, tab_key, enabled FROM persona_tab_permissions ORDER BY role, tab_key",
    )
    .fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(rows) => HttpResponse::Ok().json(rows),
        Err(e) => {
            error!(error = ?e, "[TAB_PERMISSIONS] failed to list tab permissions");
            error_response(
                actix_web::http::StatusCode::INTERNAL_SERVER_ERROR,
                "DB error",
                "DB_ERROR",
            )
        }
    }
}

/// PUT /api/superadmin/tab_permissions — bulk upsert. Super Admin only.
///
/// Input validation (ASVS V5): rejects any `role`/`tab_key` outside the fixed, code-defined
/// universe. Anti-lockout (server-enforced, not just UI): refuses any update that would
/// disable `super_admin` x `tab_permissions` -- Host can never lock themselves out of the
/// editor that controls this very table.
pub async fn update_tab_permissions(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    body: web::Json<UpdateTabPermissionsRequest>,
) -> impl Responder {
    let claims = match check_auth_bearer(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    for update in &body.updates {
        if !VALID_TAB_ROLES.contains(&update.role.as_str()) {
            return error_response(
                actix_web::http::StatusCode::BAD_REQUEST,
                "role must be one of: super_admin, tech_admin, paralegal",
                "INVALID_ROLE",
            );
        }
        if !VALID_TAB_KEYS.contains(&update.tab_key.as_str()) {
            return error_response(
                actix_web::http::StatusCode::BAD_REQUEST,
                "tab_key is not a recognized tab",
                "INVALID_TAB_KEY",
            );
        }
        if update.role == "super_admin" && update.tab_key == "tab_permissions" && !update.enabled {
            return error_response(
                actix_web::http::StatusCode::BAD_REQUEST,
                "super_admin's own tab_permissions access cannot be disabled",
                "LOCKOUT_PREVENTED",
            );
        }
    }

    let mut tx = match pool.begin().await {
        Ok(t) => t,
        Err(e) => {
            error!(error = ?e, "[TAB_PERMISSIONS] failed to start update transaction");
            return error_response(
                actix_web::http::StatusCode::INTERNAL_SERVER_ERROR,
                "DB error",
                "DB_ERROR",
            );
        }
    };

    for update in &body.updates {
        if let Err(e) = sqlx::query!(
            "UPDATE persona_tab_permissions
             SET enabled = $1, updated_by_user_id = $2, updated_at = NOW()
             WHERE role = $3 AND tab_key = $4",
            update.enabled,
            claims.user_id,
            update.role,
            update.tab_key
        )
        .execute(&mut *tx)
        .await
        {
            error!(error = ?e, "[TAB_PERMISSIONS] failed to update row");
            return error_response(
                actix_web::http::StatusCode::INTERNAL_SERVER_ERROR,
                "DB error",
                "DB_ERROR",
            );
        }
    }

    if let Err(e) = tx.commit().await {
        error!(error = ?e, "[TAB_PERMISSIONS] failed to commit update");
        return error_response(
            actix_web::http::StatusCode::INTERNAL_SERVER_ERROR,
            "DB error",
            "DB_ERROR",
        );
    }

    log_event(
        pool.get_ref(),
        LogEventParams {
            category: "account_admin",
            event_type: "account_admin.tab_permissions_updated",
            severity: "info",
            actor_user_id: Some(claims.user_id),
            actor_npub: Some(&claims.sub),
            actor_role: Some(&claims.role),
            message: "Tab permissions updated",
            details: Some(serde_json::json!({ "updated_count": body.updates.len() })),
        },
    )
    .await;

    HttpResponse::Ok().json(serde_json::json!({ "status": "ok" }))
}

/// GET /api/tab_permissions/me — bearer-authenticated, any role. Role is derived from the
/// validated JWT claims, never from a client-supplied parameter (A01). UI-convenience only.
pub async fn get_my_tab_permissions(req: HttpRequest, pool: web::Data<PgPool>) -> impl Responder {
    let claims = match check_auth_bearer(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    if !VALID_TAB_ROLES.contains(&claims.role.as_str()) {
        // Roles outside the dashboard-shell universe (client, lawyer) simply see no tabs.
        return HttpResponse::Ok().json(serde_json::json!({ "tab_keys": [] }));
    }

    let result: Result<Vec<String>, sqlx::Error> = sqlx::query_scalar(
        "SELECT tab_key FROM persona_tab_permissions WHERE role = $1 AND enabled = true ORDER BY tab_key",
    )
    .bind(&claims.role)
    .fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(tab_keys) => HttpResponse::Ok().json(serde_json::json!({ "tab_keys": tab_keys })),
        Err(e) => {
            error!(error = ?e, "[TAB_PERMISSIONS] failed to fetch my tab permissions");
            error_response(
                actix_web::http::StatusCode::INTERNAL_SERVER_ERROR,
                "DB error",
                "DB_ERROR",
            )
        }
    }
}