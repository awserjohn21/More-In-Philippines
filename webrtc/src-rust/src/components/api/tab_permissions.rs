//! Host-editable persona -> dashboard tab AUTHORIZATION matrix. This is a REAL authorization
//! source: `tab_decision` (see `authentication::tab_guard`) consults it directly, bounded by
//! the hard, code-defined `TAB_ELIGIBILITY` ceiling -- the matrix can only RESTRICT within
//! that ceiling, never grant outside it. The Super Admin column is intentionally not
//! Host-editable (anti-lockout): every tab a Super Admin is eligible for is unconditionally
//! allowed by `tab_decision`, and the PUT below rejects any attempt to disable one.

use actix_web::{web, HttpRequest, HttpResponse};
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::global_auth::{check_auth_bearer, error_response};
use crate::components::errors::ApiError;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::tab_access_cache::TabAccessCache;
use crate::components::structs::roles::{canonical_role, is_host_role};
use crate::components::structs::tab_permissions::{
    tab_eligible, TabPermissionRow, UpdateTabPermissionsRequest, VALID_TAB_KEYS, VALID_TAB_ROLES,
};

/// GET /api/superadmin/tab_permissions — full matrix, `eligible` computed server-side from the
/// ceiling (never stored). Super Admin only.
pub async fn get_tab_permissions(pool: web::Data<PgPool>) -> impl actix_web::Responder {
    let result: Result<Vec<(String, String, bool)>, sqlx::Error> = sqlx::query_as(
        "SELECT role, tab_key, enabled FROM persona_tab_permissions ORDER BY role, tab_key",
    )
    .fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(rows) => {
            let rows: Vec<TabPermissionRow> = rows
                .into_iter()
                .map(|(role, tab_key, enabled)| TabPermissionRow {
                    eligible: tab_eligible(&tab_key, &role),
                    role,
                    tab_key,
                    enabled,
                })
                .collect();
            HttpResponse::Ok().json(rows)
        }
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
/// universe, any attempt to disable a `super_admin` row (anti-lockout, widened from the old
/// single-cell `tab_permissions` check -- once the matrix gates real backend access, disabling
/// ANY super_admin row would revoke the Host's own access, not just a sidebar entry), and any
/// attempt to enable a pair outside `TAB_ELIGIBILITY` (rejecting beats silently storing a grant
/// the guard will never honor).
///
/// `INSERT ... ON CONFLICT DO UPDATE`, not a plain `UPDATE` -- the previous `UPDATE`-only form
/// silently no-op'd (0 rows affected, still `200 ok`) for any `(role, tab_key)` pair whose row
/// hadn't been seeded yet (e.g. `badge` on a DB that skipped migration 019). Now self-healing,
/// and `rows_affected` is reported so a client can tell "saved" from "nothing changed".
pub async fn update_tab_permissions(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    cache: web::Data<TabAccessCache>,
    body: web::Json<UpdateTabPermissionsRequest>,
) -> Result<HttpResponse, ApiError> {
    let claims = check_auth_bearer(&req)?;

    for update in &body.updates {
        // Stored in canonical form, whichever name the client used for the Host.
        let role = canonical_role(&update.role);
        if !VALID_TAB_ROLES.contains(&role) {
            return Err(ApiError::BadRequest(
                "role must be one of: super_admin, paralegal".into(),
            ));
        }
        if !VALID_TAB_KEYS.contains(&update.tab_key.as_str()) {
            return Err(ApiError::BadRequest(
                "tab_key is not a recognized tab".into(),
            ));
        }
        if is_host_role(role) && !update.enabled {
            return Err(ApiError::BadRequest(
                "super_admin access cannot be disabled for any tab".into(),
            ));
        }
        if update.enabled && !tab_eligible(&update.tab_key, role) {
            return Err(ApiError::BadRequest(format!(
                "{} is not eligible for the {} tab",
                update.role, update.tab_key
            )));
        }
    }

    let mut tx = pool.begin().await.map_err(|e| {
        error!(error = ?e, "[TAB_PERMISSIONS] failed to start update transaction");
        ApiError::Db(e)
    })?;

    let mut rows_affected: u64 = 0;
    for update in &body.updates {
        let result = sqlx::query!(
            "INSERT INTO persona_tab_permissions (role, tab_key, enabled, updated_by_user_id, updated_at)
             VALUES ($1, $2, $3, $4, NOW())
             ON CONFLICT (role, tab_key)
             DO UPDATE SET enabled = EXCLUDED.enabled,
                           updated_by_user_id = EXCLUDED.updated_by_user_id,
                           updated_at = NOW()",
            canonical_role(&update.role),
            update.tab_key,
            update.enabled,
            claims.user_id
        )
        .execute(&mut *tx)
        .await
        .map_err(|e| {
            error!(error = ?e, "[TAB_PERMISSIONS] failed to upsert row");
            ApiError::Db(e)
        })?;
        rows_affected += result.rows_affected();
    }

    tx.commit().await.map_err(|e| {
        error!(error = ?e, "[TAB_PERMISSIONS] failed to commit update");
        ApiError::Db(e)
    })?;

    // Synchronous reload so the process that served this PUT sees the change immediately;
    // other processes converge within `TAB_ACCESS_REFRESH_SECS`. The write already committed,
    // so a reload failure here is logged, not propagated as an error to the caller.
    if let Err(e) = cache.reload(pool.get_ref()).await {
        error!(error = ?e, "[TAB_PERMISSIONS] failed to refresh tab access cache after update");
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
            details: Some(serde_json::json!({
                "requested": body.updates.len(),
                "rows_affected": rows_affected,
            })),
        },
    )
    .await;

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "status": "ok",
        "requested": body.updates.len(),
        "rows_affected": rows_affected,
    })))
}

/// GET /api/tab_permissions/me — bearer-authenticated, any role. Role is derived from the
/// validated JWT claims, never from a client-supplied parameter (A01). Filters through the
/// ceiling as well as `enabled = true`, so the sidebar can never advertise a tab the guard
/// would reject (e.g. a stale `enabled = true` row for a pair the ceiling has since excluded).
pub async fn get_my_tab_permissions(
    req: HttpRequest,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let claims = check_auth_bearer(&req)?;

    let caller_role = canonical_role(&claims.role);
    if !VALID_TAB_ROLES.contains(&caller_role) {
        // Roles outside the dashboard-shell universe (client, lawyer) simply see no tabs.
        return Ok(HttpResponse::Ok().json(serde_json::json!({ "tab_keys": [] })));
    }

    // super_admin is unconditionally eligible for everything it's eligible for at all (see
    // `tab_decision`), so skip the enabled-flag query and return the full eligible set --
    // consistent with the guard even if a super_admin row were somehow stale/missing.
    let tab_keys: Vec<String> = if is_host_role(caller_role) {
        VALID_TAB_KEYS
            .iter()
            .filter(|t| tab_eligible(t, "super_admin"))
            .map(|t| t.to_string())
            .collect()
    } else {
        let rows: Vec<String> = sqlx::query_scalar(
            "SELECT tab_key FROM persona_tab_permissions WHERE role = $1 AND enabled = true ORDER BY tab_key",
        )
        .bind(&claims.role)
        .fetch_all(pool.get_ref())
        .await
        .map_err(|e| {
            error!(error = ?e, "[TAB_PERMISSIONS] failed to fetch my tab permissions");
            ApiError::Db(e)
        })?;
        rows.into_iter()
            .filter(|t| tab_eligible(t, &claims.role))
            .collect()
    };

    Ok(HttpResponse::Ok().json(serde_json::json!({ "tab_keys": tab_keys })))
}
