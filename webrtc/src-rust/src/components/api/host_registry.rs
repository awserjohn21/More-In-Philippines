//! HTTP side of the MoreInLaw organization registry. Every instance answers `/api/host_identity`
//! (how the maintainer proves a Host controls its address) and the public list of approved
//! organizations; only the maintainer instance has the Super Admin actions that approve,
//! suspend or remove one. A Super Admin who sees "not found" on the registry screen is on an
//! instance that is not the maintainer's, and a Host whose site fails the address check should
//! confirm that `/api/host_identity` answers with its own slug and operator key.

use actix_web::body::{BoxBody, MessageBody};
use actix_web::dev::{ServiceRequest, ServiceResponse};
use actix_web::middleware::Next;
use actix_web::{http::StatusCode, web, HttpResponse};
use nostr_sdk::prelude::*;
use sqlx::PgPool;

use crate::components::authentication::global_auth::error_response;
use crate::components::errors::ApiError;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::host_registry::{self, MaintainerInstance};
use crate::components::structs::auth::Claims;
use crate::components::structs::host_organizations::{HostOrganizationAdmin, RepublishAllResponse};

/// Answers 404 unless this is the maintainer instance, so the registry actions do not exist on
/// an ordinary Host. Registered closest to the handlers, inside the bearer and role guards.
pub async fn require_maintainer_instance(
    req: ServiceRequest,
    next: Next<impl MessageBody + 'static>,
) -> Result<ServiceResponse<BoxBody>, actix_web::Error> {
    let is_maintainer = req
        .app_data::<web::Data<MaintainerInstance>>()
        .is_some_and(|flag| flag.0);
    if !is_maintainer {
        let resp = error_response(StatusCode::NOT_FOUND, "Not found", "NOT_FOUND");
        return Ok(req.into_response(resp).map_into_boxed_body());
    }
    Ok(next.call(req).await?.map_into_boxed_body())
}

/// GET /api/host_organizations — public. The approved organizations, for the phone app.
pub async fn list_public_host_organizations(
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    Ok(HttpResponse::Ok().json(host_registry::list_public(pool.get_ref()).await?))
}

/// GET /api/host/registry/organizations — every organization with its status.
pub async fn list_host_organizations(pool: web::Data<PgPool>) -> Result<HttpResponse, ApiError> {
    let rows = host_registry::list_all(pool.get_ref()).await?;
    let admin: Vec<HostOrganizationAdmin> = rows.iter().map(host_registry::to_admin).collect();
    Ok(HttpResponse::Ok().json(admin))
}

async fn audit(
    pool: &PgPool,
    claims: &Claims,
    event_type: &'static str,
    message: &'static str,
    ok: bool,
    details: serde_json::Value,
) {
    log_event(
        pool,
        LogEventParams {
            category: "account_admin",
            event_type,
            severity: if ok { "info" } else { "warning" },
            actor_user_id: Some(claims.user_id),
            actor_npub: Some(&claims.sub),
            actor_role: Some(&claims.role),
            message,
            details: Some(details),
        },
    )
    .await;
}

macro_rules! org_action {
    ($name:ident, $call:path, $event:literal, $message:literal) => {
        pub async fn $name(
            claims: Claims,
            pool: web::Data<PgPool>,
            id: web::Path<i32>,
        ) -> Result<HttpResponse, ApiError> {
            let id = id.into_inner();
            let result = $call(pool.get_ref(), id, Some(claims.user_id)).await;
            audit(
                pool.get_ref(),
                &claims,
                $event,
                $message,
                result.is_ok(),
                serde_json::json!({ "organization_id": id, "success": result.is_ok() }),
            )
            .await;
            Ok(HttpResponse::Ok().json(host_registry::to_admin(&result?)))
        }
    };
}

org_action!(
    approve_host_organization,
    host_registry::approve,
    "account_admin.host_organization_approved",
    "Host organization approval attempted"
);
org_action!(
    suspend_host_organization,
    host_registry::suspend,
    "account_admin.host_organization_suspended",
    "Host organization suspension attempted"
);
org_action!(
    remove_host_organization,
    host_registry::remove,
    "account_admin.host_organization_removed",
    "Host organization removal attempted"
);

/// POST /api/host/registry/organizations/{id}/reverify — asks the site who it is again.
pub async fn reverify_host_organization(
    claims: Claims,
    pool: web::Data<PgPool>,
    id: web::Path<i32>,
) -> Result<HttpResponse, ApiError> {
    let id = id.into_inner();
    let result = host_registry::reverify(pool.get_ref(), id).await;
    audit(
        pool.get_ref(),
        &claims,
        "account_admin.host_organization_reverified",
        "Host organization address check attempted",
        result.is_ok(),
        serde_json::json!({ "organization_id": id, "success": result.is_ok() }),
    )
    .await;
    Ok(HttpResponse::Ok().json(host_registry::to_admin(&result?)))
}

/// POST /api/host/registry/sync — reads registrations from the relays now instead of waiting
/// for the timer.
pub async fn sync_host_registry(
    claims: Claims,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let result = host_registry::sync_once(pool.get_ref()).await;
    audit(
        pool.get_ref(),
        &claims,
        "account_admin.host_registry_synced",
        "Host registry sync attempted",
        result.is_ok(),
        serde_json::json!({ "success": result.is_ok() }),
    )
    .await;
    Ok(HttpResponse::Ok().json(result?))
}

/// POST /api/host/registry/republish_all — signs and publishes every approved entry again.
pub async fn republish_all_host_entries(
    claims: Claims,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let result = host_registry::republish_all(pool.get_ref(), Some(claims.user_id)).await;
    audit(
        pool.get_ref(),
        &claims,
        "account_admin.host_directory_republished_all",
        "Host directory republish of all entries attempted",
        result.is_ok(),
        serde_json::json!({ "success": result.is_ok() }),
    )
    .await;
    let (published, failed) = result?;
    Ok(HttpResponse::Ok().json(RepublishAllResponse { published, failed }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use actix_web::middleware::from_fn;
    use actix_web::{test as actix_test, App};

    #[actix_web::test]
    async fn registry_routes_404_when_not_maintainer() {
        let app = actix_test::init_service(
            App::new()
                .app_data(web::Data::new(MaintainerInstance(false)))
                .service(
                    web::resource("/registry")
                        .wrap(from_fn(require_maintainer_instance))
                        .route(web::get().to(|| async { HttpResponse::Ok().finish() })),
                ),
        )
        .await;
        let resp = actix_test::call_service(
            &app,
            actix_test::TestRequest::get().uri("/registry").to_request(),
        )
        .await;
        assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    }

    #[actix_web::test]
    async fn registry_routes_answer_on_the_maintainer_instance() {
        let app = actix_test::init_service(
            App::new()
                .app_data(web::Data::new(MaintainerInstance(true)))
                .service(
                    web::resource("/registry")
                        .wrap(from_fn(require_maintainer_instance))
                        .route(web::get().to(|| async { HttpResponse::Ok().finish() })),
                ),
        )
        .await;
        let resp = actix_test::call_service(
            &app,
            actix_test::TestRequest::get().uri("/registry").to_request(),
        )
        .await;
        assert_eq!(resp.status(), StatusCode::OK);
    }

    #[actix_web::test]
    async fn registry_routes_404_when_the_flag_was_never_registered() {
        let app = actix_test::init_service(
            App::new().service(
                web::resource("/registry")
                    .wrap(from_fn(require_maintainer_instance))
                    .route(web::get().to(|| async { HttpResponse::Ok().finish() })),
            ),
        )
        .await;
        let resp = actix_test::call_service(
            &app,
            actix_test::TestRequest::get().uri("/registry").to_request(),
        )
        .await;
        assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    }
}
