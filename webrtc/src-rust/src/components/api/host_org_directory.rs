//! Super-Admin-only endpoint for the kind-30778 org directory (see
//! `services::nostr_org_directory`). Mounted under the same `/superadmin/host_group` scope as
//! the kind-30000 roster.

use actix_web::{web, HttpResponse};
use sqlx::PgPool;

use crate::components::errors::ApiError;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::nostr_org_directory::publish_host_org_directory;
use crate::components::structs::auth::Claims;
use crate::components::structs::host_org_directory::RepublishHostOrgDirectoryResponse;

/// POST /api/superadmin/host_group/directory/republish — signs and publishes the kind-30778
/// org directory event and returns the result. Failures are surfaced to the caller, same as
/// the roster republish endpoint (see `nostr_org_directory` module doc).
pub async fn republish_host_org_directory(
    claims: Claims,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let result = publish_host_org_directory(pool.get_ref(), claims.user_id).await;

    log_event(
        pool.get_ref(),
        LogEventParams {
            category: "account_admin",
            event_type: "account_admin.host_org_directory_republished",
            severity: if result.is_ok() { "info" } else { "warn" },
            actor_user_id: Some(claims.user_id),
            actor_npub: Some(&claims.sub),
            actor_role: Some(&claims.role),
            message: "Host org directory republish attempted",
            details: Some(serde_json::json!({
                "success": result.is_ok(),
            })),
        },
    )
    .await;

    let event_id = result?;
    Ok(HttpResponse::Ok().json(RepublishHostOrgDirectoryResponse { event_id }))
}
