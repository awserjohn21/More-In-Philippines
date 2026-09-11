//! Room-access answer for out-of-process consumers — chiefly `yjs-server.cjs`, which
//! terminates the Yjs document socket but has no database connection and so cannot
//! evaluate the booking policy itself.

use actix_web::{web, HttpResponse};
use serde::Serialize;
use sqlx::PgPool;
use tracing::warn;

use crate::components::authentication::room_auth::{room_access, RoomAccess};
use crate::components::errors::ApiError;
use crate::components::structs::auth::Claims;

/// Small and stable on purpose: Node parses this on every document-socket upgrade.
#[derive(Serialize)]
pub struct RoomAccessResponse {
    allowed: bool,
    /// `"host"` or `"participant"`; omitted entirely when denied.
    #[serde(skip_serializing_if = "Option::is_none")]
    role: Option<&'static str>,
    room_id: i32,
}

/// GET /api/rooms/{room_id}/access
///
/// Answers **200 for every decision**, allow or deny. That is deliberate: the caller is a
/// server-side proxy that must fail closed, and it needs to distinguish "the policy said
/// no" from "the policy couldn't run". Any non-2xx — 401 from the auth middleware, 500
/// from a dead pool, a 502 from a reverse proxy — is then unambiguously "broken, deny".
/// Returning 403 for a denial would collide with the middleware's own 403 and force Node
/// to string-match on `code` to tell them apart.
///
/// No information leaks by saying `allowed: false`: a caller only ever learns about their
/// own access, which they discover anyway by trying to connect.
pub async fn get_room_access(
    claims: Claims,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> Result<HttpResponse, ApiError> {
    // Parsed by hand rather than via `web::Path<i32>`: actix's extractor failure produces
    // a plain-text 400 that breaks the {error, code, details} contract.
    let room_id: i32 = path
        .into_inner()
        .parse()
        .map_err(|_| ApiError::BadRequest("Invalid room ID".into()))?;

    let access = room_access(pool.get_ref(), &claims, room_id).await?;
    if access == RoomAccess::Denied {
        warn!(user_id = claims.user_id, room_id, role = %claims.role, "[room-auth] access denied");
    }

    Ok(HttpResponse::Ok().json(RoomAccessResponse {
        allowed: access.allowed(),
        role: access.role(),
        room_id,
    }))
}
