//! Super-Admin-only endpoint for the kind-30778 org directory (see
//! `services::nostr_org_directory`). Mounted under the same `/superadmin/host_group` scope as
//! the kind-30000 roster.

use actix_web::{web, HttpResponse};
use serde::Deserialize;
use sqlx::PgPool;
use tracing::error;

use crate::components::errors::ApiError;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::nostr_keys::host_operator_keys;
use crate::components::services::nostr_org_directory::{
    badge_relays, maintainer_pubkey_hex, normalize_org_coordinates, org_coordinate,
    org_list_not_configured, publish_host_org_directory, publish_org_list, ORG_DIRECTORY_KIND,
    ORG_LIST_D, ORG_LIST_KIND,
};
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

/// Body of `PUT /api/superadmin/org_directory/list`.
#[derive(Debug, Deserialize)]
pub struct UpdateOrgListRequest {
    pub listed: Vec<String>,
}

/// GET /api/org_directory — public descriptor the landing page needs to read the Host's
/// directory and curated list from relays. Public keys and config only, never secrets.
pub async fn get_org_directory(pool: web::Data<PgPool>) -> Result<HttpResponse, ApiError> {
    let listed: Vec<String> =
        sqlx::query_scalar("SELECT listed_orgs FROM host_org_directory_state WHERE id = 1")
            .fetch_optional(pool.get_ref())
            .await
            .map_err(|e| {
                error!(error = ?e, "[ORG_LIST] failed to load listed orgs");
                ApiError::Db(e)
            })?
            .unwrap_or_default();

    let maintainer = maintainer_pubkey_hex();
    let host = host_operator_keys().map(|k| k.public_key().to_hex());
    let slug = std::env::var("HOST_ORG_SLUG")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let own = match (&maintainer, &slug) {
        (Some(m), Some(s)) => Some(org_coordinate(m, s)),
        _ => None,
    };
    Ok(HttpResponse::Ok()
        .insert_header(("Cache-Control", "no-store"))
        .json(serde_json::json!({
            "maintainer_pubkey": maintainer,
            "host_pubkey": host,
            "relays": badge_relays(),
            "entry_kind": ORG_DIRECTORY_KIND,
            "list_kind": ORG_LIST_KIND,
            "list_d": ORG_LIST_D,
            "listed": listed,
            "own": own,
        })))
}

/// PUT /api/superadmin/org_directory/list — Host only. Saves the curated list, then publishes
/// the kind-30779 event; a publish failure is returned but the save stays.
pub async fn update_org_list(
    claims: Claims,
    pool: web::Data<PgPool>,
    body: web::Json<UpdateOrgListRequest>,
) -> Result<HttpResponse, ApiError> {
    let maintainer = maintainer_pubkey_hex().ok_or_else(org_list_not_configured)?;
    let listed =
        normalize_org_coordinates(&body.listed, &maintainer).map_err(|e| ApiError::Coded {
            status: actix_web::http::StatusCode::BAD_REQUEST,
            code: e.code,
            message: e.message,
        })?;
    if host_operator_keys().is_none() || badge_relays().is_empty() {
        return Err(org_list_not_configured());
    }

    sqlx::query(
        "UPDATE host_org_directory_state SET listed_orgs = $1, updated_by_user_id = $2
          WHERE id = 1",
    )
    .bind(&listed)
    .bind(claims.user_id)
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "[ORG_LIST] failed to save listed orgs");
        ApiError::Db(e)
    })?;

    let result = publish_org_list(pool.get_ref(), &listed, claims.user_id).await;

    log_event(
        pool.get_ref(),
        LogEventParams {
            category: "account_admin",
            event_type: "account_admin.org_list_updated",
            severity: if result.is_ok() { "info" } else { "warn" },
            actor_user_id: Some(claims.user_id),
            actor_npub: Some(&claims.sub),
            actor_role: Some(&claims.role),
            message: "Host organization list updated",
            details: Some(serde_json::json!({
                "count": listed.len(),
                "published": result.is_ok(),
            })),
        },
    )
    .await;

    let published = result?;
    Ok(HttpResponse::Ok().json(serde_json::json!({
        "listed": listed,
        "last_list_event_id": published.event_id,
        "last_list_published_at": published
            .published_at
            .to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
    })))
}
