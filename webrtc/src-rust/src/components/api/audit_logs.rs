//! GET /api/audit_logs -- paginated, filterable read path for the structured audit log.
//! Gated by the `logs` tab authorization matrix (bounded by the super_admin/tech_admin/
//! paralegal ceiling), not a hardcoded role check -- see `authentication::tab_guard`.

use actix_web::{web, HttpRequest, HttpResponse};
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::tab_guard::require_tab_access;
use crate::components::errors::ApiError;
use crate::components::structs::audit_log::AuditLogItem;
use crate::components::structs::tab_permissions::TAB_LOGS;

const DEFAULT_LIMIT: i64 = 50;
const MAX_LIMIT: i64 = 200;

/// GET /api/audit_logs?category=...&severity=...&limit=...&offset=...
pub async fn list_audit_logs(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    query: web::Query<std::collections::HashMap<String, String>>,
) -> Result<HttpResponse, ApiError> {
    require_tab_access(&req, TAB_LOGS)?;

    let category = query.get("category").filter(|s| !s.is_empty());
    let severity = query.get("severity").filter(|s| !s.is_empty());

    let limit = query
        .get("limit")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(DEFAULT_LIMIT)
        .clamp(1, MAX_LIMIT);
    let offset = query
        .get("offset")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(0)
        .max(0);

    let result = sqlx::query_as::<_, AuditLogItem>(
        "SELECT id, occurred_at, category, event_type, severity, actor_user_id, actor_npub,
                actor_role, message, details
         FROM audit_logs
         WHERE ($1::text IS NULL OR category = $1)
           AND ($2::text IS NULL OR severity = $2)
         ORDER BY occurred_at DESC
         LIMIT $3 OFFSET $4",
    )
    .bind(category)
    .bind(severity)
    .bind(limit)
    .bind(offset)
    .fetch_all(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "[AUDIT] failed to list audit logs");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(result))
}
