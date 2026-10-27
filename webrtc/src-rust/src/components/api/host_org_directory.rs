//! Host Dashboard action that applies this organization to the MoreInLaw directory. Pressing it
//! publishes this Host's registration (kind 30779, signed with its operator key); the maintainer
//! instance then verifies the site and a Super Admin there approves it. If the organization
//! never shows up as pending on the maintainer side, check that this instance's badge relays
//! overlap the maintainer's registry relays, and that the operator key and organization details
//! are configured.
//!
//! On the maintainer instance the registration is also added to the registry directly, so the
//! maintainer's own organization does not depend on a relay round trip to appear as pending.
//!
//! Mounted under the same `/host/organization` scope as the kind-30000 roster.

use actix_web::{web, HttpResponse};
use sqlx::PgPool;
use tracing::warn;

use crate::components::errors::ApiError;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::host_registration::publish_host_registration;
use crate::components::services::host_registry::{
    ingest_events, MaintainerInstance, MAX_PENDING_ROWS,
};
use crate::components::services::nostr_keys::maintainer_pubkey;
use crate::components::services::nostr_org_directory::{registry_relays, ORG_DIRECTORY_KIND};
use crate::components::structs::auth::Claims;
use crate::components::structs::host_org_directory::{
    OrgDirectoryDescriptor, RepublishHostOrgDirectoryResponse,
};

/// POST /api/host/organization/directory/republish — signs and publishes this Host's
/// registration and returns its event id. Failures are surfaced to the caller, same as the
/// roster republish endpoint.
pub async fn republish_host_org_directory(
    claims: Claims,
    pool: web::Data<PgPool>,
    maintainer: web::Data<MaintainerInstance>,
) -> Result<HttpResponse, ApiError> {
    let result = publish_host_registration().await;

    log_event(
        pool.get_ref(),
        LogEventParams {
            category: "account_admin",
            event_type: "account_admin.host_registration_published",
            severity: if result.is_ok() { "info" } else { "warning" },
            actor_user_id: Some(claims.user_id),
            actor_npub: Some(&claims.sub),
            actor_role: Some(&claims.role),
            message: "Host registration publish attempted",
            details: Some(serde_json::json!({
                "success": result.is_ok(),
            })),
        },
    )
    .await;

    let event = result?;
    if maintainer.0 {
        let added = ingest_events(
            pool.get_ref(),
            std::slice::from_ref(&event),
            MAX_PENDING_ROWS,
        )
        .await;
        if let Err(e) = added {
            warn!(error = %e, "[HOST_REGISTRY] could not add this instance's own registration");
        }
    }
    Ok(HttpResponse::Ok().json(RepublishHostOrgDirectoryResponse {
        event_id: event.id.to_hex(),
    }))
}

/// GET /api/org_directory (public) — where `/organizations` reads the maintainer-signed
/// kind-30778 entries. `maintainer_pubkey` is null when none is configured.
pub async fn get_org_directory() -> HttpResponse {
    HttpResponse::Ok().json(OrgDirectoryDescriptor {
        maintainer_pubkey: maintainer_pubkey().map(|pk| pk.to_hex()),
        relays: registry_relays(),
        entry_kind: ORG_DIRECTORY_KIND,
    })
}
