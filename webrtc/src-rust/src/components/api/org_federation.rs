//! HTTP side of the organization federation (see `services/org_federation.rs`). Public: the
//! summary behind the /organizations page and the leaderboard, the "hello" an organization sends
//! to introduce itself, and the signed verified list served only to approved peers over NIP-98.
//! Host only: the Federation panel on the Host Dashboard.

use actix_web::http::{header::AUTHORIZATION, StatusCode};
use actix_web::{web, HttpRequest, HttpResponse};
use nostr_sdk::prelude::JsonUtil;
use sqlx::PgPool;

use crate::components::errors::ApiError;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::org_federation::{
    self as fed, admin_org, get_org, is_active_peer, own_api_base, run_proof, VERIFICATIONS_PATH,
};
use crate::components::structs::auth::Claims;
use crate::components::structs::org_federation::*;

const MAX_NOTE_CHARS: usize = 500;

fn coded(status: StatusCode, code: &'static str, message: &str) -> ApiError {
    ApiError::Coded {
        status,
        code,
        message: message.to_string(),
    }
}

/// GET /api/federation/summary — public. Proved, visible organizations with counts only.
pub async fn get_summary(pool: web::Data<PgPool>) -> Result<HttpResponse, ApiError> {
    Ok(HttpResponse::Ok().json(fed::public_summary(pool.get_ref()).await?))
}

/// POST /api/federation/hello — public, rate limited. An organization introduces itself; it is
/// proved and queued as a pending peer, never activated.
pub async fn post_hello(
    pool: web::Data<PgPool>,
    body: web::Json<UrlBody>,
) -> Result<HttpResponse, ApiError> {
    fed::add_org_by_url(pool.get_ref(), &body.url, true, body.registration.as_ref()).await?;
    Ok(HttpResponse::Accepted().json(HelloResponse { status: "queued" }))
}

/// GET /api/federation/verifications — approved peers only, authenticated with NIP-98.
pub async fn get_verifications(
    req: HttpRequest,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let base = own_api_base().ok_or_else(|| {
        coded(
            StatusCode::SERVICE_UNAVAILABLE,
            "FEDERATION_NOT_CONFIGURED",
            "This instance's address is not configured.",
        )
    })?;
    let expected = format!("{base}{VERIFICATIONS_PATH}");
    let header = req
        .headers()
        .get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| {
            coded(
                StatusCode::UNAUTHORIZED,
                "NIP98_INVALID",
                "A Nostr Authorization header is required.",
            )
        })?;
    let pubkey = fed::verify_nip98(header, &expected, "GET")
        .map_err(|e| coded(StatusCode::UNAUTHORIZED, "NIP98_INVALID", &e))?;
    if !is_active_peer(pool.get_ref(), &pubkey.to_hex()).await? {
        return Err(coded(
            StatusCode::FORBIDDEN,
            "NOT_A_PEER",
            "This organization is not an approved peer of this instance.",
        ));
    }
    let event = fed::current_verified_list(pool.get_ref()).await?;
    Ok(HttpResponse::Ok()
        .content_type("application/json")
        .body(event.as_json()))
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

async fn admin_one(pool: &PgPool, id: i64) -> Result<AdminOrg, ApiError> {
    let org = get_org(pool, id).await?;
    let notes = fed::verified_notes(pool).await?;
    let peers = fed::peer_lists(pool).await?;
    Ok(admin_org(&org, &notes, &peers))
}

/// GET /api/host/federation/orgs
pub async fn list_orgs(pool: web::Data<PgPool>) -> Result<HttpResponse, ApiError> {
    Ok(HttpResponse::Ok().json(fed::admin_list(pool.get_ref()).await?))
}

/// POST /api/host/federation/orgs — add an organization by its portal address.
pub async fn add_org(
    claims: Claims,
    pool: web::Data<PgPool>,
    body: web::Json<UrlBody>,
) -> Result<HttpResponse, ApiError> {
    let result =
        fed::add_org_by_url(pool.get_ref(), &body.url, false, body.registration.as_ref()).await;
    audit(
        pool.get_ref(),
        &claims,
        "account_admin.federation_org_added",
        "Federation organization add attempted",
        result.is_ok(),
        serde_json::json!({ "organization_id": result.as_ref().ok().map(|o| o.id), "success": result.is_ok() }),
    )
    .await;
    let org = result?;
    Ok(HttpResponse::Ok().json(admin_one(pool.get_ref(), org.id).await?))
}

/// POST /api/host/federation/orgs/{id}/verify
pub async fn verify_org(
    claims: Claims,
    pool: web::Data<PgPool>,
    id: web::Path<i64>,
    body: Option<web::Json<VerifyBody>>,
) -> Result<HttpResponse, ApiError> {
    let id = id.into_inner();
    let org = get_org(pool.get_ref(), id).await?;
    if org.source == SOURCE_SELF {
        return Err(ApiError::ConflictWithCode(
            "An instance cannot verify itself.".to_string(),
            "CANNOT_VERIFY_SELF",
        ));
    }
    if org.proof_status != PROOF_PROVED {
        return Err(ApiError::ConflictWithCode(
            "Only an organization whose address is proved can be verified.".to_string(),
            "ORG_NOT_PROVED",
        ));
    }
    let note = body
        .and_then(|b| b.into_inner().note)
        .map(|n| n.trim().chars().take(MAX_NOTE_CHARS).collect::<String>())
        .filter(|n| !n.is_empty());
    sqlx::query(
        "INSERT INTO org_verifications (org_id, verified_by, note) VALUES ($1, $2, $3)
         ON CONFLICT (org_id) DO UPDATE SET verified_by = EXCLUDED.verified_by, note = EXCLUDED.note",
    )
    .bind(id)
    .bind(i64::from(claims.user_id))
    .bind(note)
    .execute(pool.get_ref())
    .await?;
    audit(
        pool.get_ref(),
        &claims,
        "account_admin.federation_org_verified",
        "Federation organization verified",
        true,
        serde_json::json!({ "organization_id": id }),
    )
    .await;
    Ok(HttpResponse::Ok().json(admin_one(pool.get_ref(), id).await?))
}

/// DELETE /api/host/federation/orgs/{id}/verify
pub async fn unverify_org(
    claims: Claims,
    pool: web::Data<PgPool>,
    id: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    let id = id.into_inner();
    let org = get_org(pool.get_ref(), id).await?;
    if org.source == SOURCE_SELF {
        return Err(ApiError::ConflictWithCode(
            "An instance cannot verify itself.".to_string(),
            "CANNOT_VERIFY_SELF",
        ));
    }
    sqlx::query("DELETE FROM org_verifications WHERE org_id = $1")
        .bind(id)
        .execute(pool.get_ref())
        .await?;
    audit(
        pool.get_ref(),
        &claims,
        "account_admin.federation_org_unverified",
        "Federation organization unverified",
        true,
        serde_json::json!({ "organization_id": id }),
    )
    .await;
    Ok(HttpResponse::Ok().json(admin_one(pool.get_ref(), id).await?))
}

/// POST /api/host/federation/orgs/{id}/peer — accept a peer, hide an organization, or reset.
pub async fn set_peer_status(
    claims: Claims,
    pool: web::Data<PgPool>,
    id: web::Path<i64>,
    body: web::Json<PeerBody>,
) -> Result<HttpResponse, ApiError> {
    let id = id.into_inner();
    let status = match body.status.as_str() {
        s @ (PEER_ACTIVE | PEER_BLOCKED | PEER_NONE) => s,
        _ => {
            return Err(ApiError::BadRequest(
                "status must be active, blocked or none.".to_string(),
            ))
        }
    };
    let org = get_org(pool.get_ref(), id).await?;
    if org.source == SOURCE_SELF {
        return Err(ApiError::ConflictWithCode(
            "This instance cannot be its own peer.".to_string(),
            "CANNOT_PEER_SELF",
        ));
    }
    if status == PEER_ACTIVE && org.proof_status != PROOF_PROVED {
        return Err(ApiError::ConflictWithCode(
            "Only an organization whose address is proved can become a peer.".to_string(),
            "ORG_NOT_PROVED",
        ));
    }
    sqlx::query("UPDATE federation_orgs SET peer_status = $2, updated_at = now() WHERE id = $1")
        .bind(id)
        .bind(status)
        .execute(pool.get_ref())
        .await?;
    audit(
        pool.get_ref(),
        &claims,
        "account_admin.federation_peer_changed",
        "Federation peer status changed",
        true,
        serde_json::json!({ "organization_id": id, "status": status }),
    )
    .await;
    Ok(HttpResponse::Ok().json(admin_one(pool.get_ref(), id).await?))
}

/// POST /api/host/federation/orgs/{id}/recheck — runs the address proof again.
pub async fn recheck_org(
    pool: web::Data<PgPool>,
    id: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    let id = id.into_inner();
    let org = get_org(pool.get_ref(), id).await?;
    if org.source != SOURCE_SELF {
        run_proof(pool.get_ref(), &org).await?;
    }
    Ok(HttpResponse::Ok().json(admin_one(pool.get_ref(), id).await?))
}

/// POST /api/host/federation/sync — runs a sync now instead of waiting for the timer.
pub async fn sync_now(claims: Claims, pool: web::Data<PgPool>) -> Result<HttpResponse, ApiError> {
    let result = fed::sync_federation(pool.get_ref()).await;
    audit(
        pool.get_ref(),
        &claims,
        "account_admin.federation_synced",
        "Federation sync attempted",
        result.is_ok(),
        serde_json::json!({ "success": result.is_ok() }),
    )
    .await;
    Ok(HttpResponse::Ok().json(result?))
}
