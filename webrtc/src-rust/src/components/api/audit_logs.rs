//! GET /api/audit_logs -- paginated, filterable read path for the structured audit log.
//! Gated to tech_admin/super_admin via the existing `require_tech_admin` inline guard (which
//! already allows both roles).

use actix_web::{web, HttpRequest, HttpResponse, Responder};
use sqlx::PgPool;
use tracing::error;

use crate::components::api::tech_admin_onboarding::require_tech_admin;
use crate::components::structs::audit_log::AuditLogItem;

const DEFAULT_LIMIT: i64 = 50;
const MAX_LIMIT: i64 = 200;

/// GET /api/audit_logs?category=...&severity=...&limit=...&offset=...
pub async fn list_audit_logs(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    query: web::Query<std::collections::HashMap<String, String>>,
) -> impl Responder {
    if let Err(resp) = require_tech_admin(&req) {
        return resp;
    }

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
    .await;

    match result {
        Ok(items) => HttpResponse::Ok().json(items),
        Err(e) => {
            error!(error = ?e, "[AUDIT] failed to list audit logs");
            HttpResponse::InternalServerError()
                .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }))
        }
    }
}