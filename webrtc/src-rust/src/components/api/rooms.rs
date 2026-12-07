//! Tells the notes and video servers whether someone may open the session running in a lawyer's
//! room. This runs when the user enters a consultation; refused, they wait at "Waiting to join"
//! until the lawyer admits them, or see the notes as stuck connecting if it wrongly says no.
//!
//! Room-access answer for out-of-process consumers — chiefly `yjs-server.cjs`, which
//! terminates the Yjs document socket but has no database connection and so cannot
//! evaluate the booking policy itself.

use actix_web::{web, HttpResponse};
use serde::Serialize;
use sqlx::PgPool;
use tracing::warn;

use crate::components::authentication::room_auth::{
    current_session_epoch, session_member_access, RoomAccess,
};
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
    /// The session the room is on now, sent only with an allow: a document or peer named for
    /// any other session is refused, so a past or future session's name opens nothing.
    #[serde(skip_serializing_if = "Option::is_none")]
    session_epoch: Option<i32>,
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
///
/// The question is session membership ([`session_member_access`]), not a booking: the next
/// client's booking opens 15 minutes before the previous client's session ends.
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

    let mut access = session_member_access(pool.get_ref(), &claims, room_id).await?;
    let session_epoch = if access.allowed() {
        current_session_epoch(pool.get_ref(), room_id).await?
    } else {
        None
    };
    // A lawyer whose `rooms` row is missing has no session to open.
    if session_epoch.is_none() {
        access = RoomAccess::Denied;
    }
    if access == RoomAccess::Denied {
        warn!(user_id = claims.user_id, room_id, role = %claims.role, "[room-auth] access denied");
    }

    Ok(HttpResponse::Ok().json(RoomAccessResponse {
        allowed: access.allowed(),
        role: access.role(),
        room_id,
        session_epoch,
    }))
}
