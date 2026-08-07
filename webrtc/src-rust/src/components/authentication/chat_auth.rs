//! Authorization for 1:1 chat (`/api/chat/*` and the `/ws/dm/{peer_npub}` upgrade).
//!
//! Chat is deliberately *not* covered by `require_approved_lawyer_role`: clients are
//! the other half of every conversation, so a lawyer-only guard would lock out every
//! client caller (`Client/Calendar/calendar.tsx` posts to `/api/chat/send` when booking).

use actix_web::{http::StatusCode, web, HttpMessage};
use tracing::{error, warn};

use crate::components::authentication::global_auth::error_response;
use crate::components::authentication::lawyer_auth::is_approved_lawyer_cached;
use crate::components::services::approval_cache::ApprovalCache;
use crate::components::structs::auth::Claims;

/// Shared chat access policy, in one place because two very different call sites need it:
/// the `require_chat_participant` middleware below, and `ws_dm`, which is a plain handler
/// performing a WebSocket upgrade and so can't be wrapped by scope middleware.
///
/// - `client` — always allowed. The role is bound at login and never client-supplied,
///   the same trust level every other guard in this codebase places in `claims.role`.
/// - `lawyer` — only when approved, via [`is_approved_lawyer_cached`]. Pending and rejected
///   lawyers hold a full `lawyer`-role token by design (they need `/profile` to check
///   status and resubmit), so the role alone proves nothing here.
/// - anything else — denied. No other persona has chat UI; `super_admin`, `paralegal` and
///   `tech_admin` all fall through to `false`.
///
/// `Ok(false)` means "definitively not allowed"; `Err` means "couldn't determine". Callers
/// must map those to 403 and 500 respectively — never treat a DB failure as a decision.
pub async fn chat_access_allowed(
    cache: &ApprovalCache,
    pool: &sqlx::PgPool,
    claims: &Claims,
) -> Result<bool, sqlx::Error> {
    match claims.role.as_str() {
        "client" => Ok(true),
        "lawyer" => is_approved_lawyer_cached(cache, pool, claims.user_id).await,
        _ => Ok(false),
    }
}

/// `middleware::from_fn` guard for the `/api/chat` scope.
///
/// Must be registered *before* `bearer_auth_middleware` in `.wrap()` order — actix runs
/// middleware in reverse-registration order, so
/// `.wrap(from_fn(require_chat_participant)).wrap(from_fn(bearer_auth_middleware))`
/// ensures bearer auth has populated `Claims` before this runs.
///
/// Proves only that the caller is entitled to *use* chat, not that they belong to the
/// conversation named in the path — handlers still bind membership themselves (see
/// `ensure_participant` in `api/chat.rs`).
pub async fn require_chat_participant(
    req: actix_web::dev::ServiceRequest,
    next: actix_web::middleware::Next<impl actix_web::body::MessageBody + 'static>,
) -> Result<actix_web::dev::ServiceResponse<actix_web::body::BoxBody>, actix_web::Error> {
    let maybe_claims = req.extensions().get::<Claims>().cloned();
    let claims = match maybe_claims {
        Some(c) => c,
        None => {
            error!("[AUTH] chat guard ran without Claims — is bearer_auth_middleware registered after it?");
            let resp = error_response(
                StatusCode::UNAUTHORIZED,
                "Authentication required",
                "UNAUTHORIZED",
            );
            return Ok(req.into_response(resp).map_into_boxed_body());
        }
    };

    let pool = match req.app_data::<web::Data<sqlx::PgPool>>().cloned() {
        Some(pool) => pool,
        None => {
            error!(
                user_id = claims.user_id,
                "[AUTH] missing PgPool app_data for chat guard"
            );
            let resp = error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Server misconfiguration",
                "SERVER_ERROR",
            );
            return Ok(req.into_response(resp).map_into_boxed_body());
        }
    };

    let cache = match req.app_data::<web::Data<ApprovalCache>>().cloned() {
        Some(cache) => cache,
        None => {
            error!(
                user_id = claims.user_id,
                "[AUTH] missing ApprovalCache app_data for chat guard"
            );
            let resp = error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Server misconfiguration",
                "SERVER_ERROR",
            );
            return Ok(req.into_response(resp).map_into_boxed_body());
        }
    };

    match chat_access_allowed(cache.get_ref(), pool.get_ref(), &claims).await {
        Ok(true) => {}
        Ok(false) => {
            warn!(user_id = claims.user_id, role = %claims.role, "[AUTH] chat access denied");
            let resp = error_response(
                StatusCode::FORBIDDEN,
                "You are not authorized to use chat",
                "CHAT_ACCESS_DENIED",
            );
            return Ok(req.into_response(resp).map_into_boxed_body());
        }
        Err(e) => {
            error!(error = ?e, user_id = claims.user_id, "[AUTH] db error while checking chat access");
            let resp = error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to verify chat access",
                "SERVER_ERROR",
            );
            return Ok(req.into_response(resp).map_into_boxed_body());
        }
    }

    next.call(req).await.map(|res| res.map_into_boxed_body())
}
