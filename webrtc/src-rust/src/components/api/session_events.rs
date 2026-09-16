//! Audit trail for privilege-relevant actions inside a conference room.
//!
//! **These events are client-reported, and that is a deliberate limitation.** Recordings
//! are captured device-locally and never reach the server, so a client report is the only
//! evidence one existed; the same is true of a document being downloaded to disk. The
//! *actor* is server-verified (bound from the JWT, never from the body) and the room is
//! authorization-checked, so a caller can neither impersonate anyone nor log against a
//! room they cannot enter. What a caller can do is stay silent about their own actions.
//!
//! Treat this as activity traceability for honest users — the kind of record a compliance
//! review needs — not as a security control. Anything that must be enforced belongs in
//! `room_auth`, which runs server-side on every connection.

use actix_web::{web, HttpResponse};
use serde::Deserialize;
use serde_json::json;
use sqlx::PgPool;

use crate::components::authentication::room_auth::room_access;
use crate::components::errors::ApiError;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::structs::auth::Claims;

/// Event types this endpoint will record, and the human sentence each becomes.
///
/// A closed list rather than free text: `event_type` is queried and filtered in
/// ServerLogsPage, so an open field would let one caller's typo fragment the log. It also
/// keeps a client from writing arbitrary strings into a compliance record.
const ALLOWED_EVENTS: &[(&str, &str)] = &[
    ("session.recording_started", "Room recording started"),
    ("session.recording_stopped", "Room recording stopped"),
    ("session.recording_downloaded", "Room recording downloaded"),
    ("session.recording_discarded", "Room recording discarded"),
    ("session.document_created", "Session document created"),
    ("session.document_uploaded", "Session document uploaded"),
    ("session.document_downloaded", "Session document downloaded"),
    (
        "session.document_presented",
        "Session document presented to the room",
    ),
];

#[derive(Deserialize)]
pub struct SessionEventRequest {
    pub room_id: i32,
    pub event_type: String,
    /// Optional non-sensitive context — a document id, a duration. Never a document body
    /// or title: `audit_log`'s module rule forbids putting content in `details`, and this
    /// endpoint is reachable by clients.
    #[serde(default)]
    pub document_id: Option<i64>,
}

/// POST /api/session_events
pub async fn record_session_event(
    claims: Claims,
    pool: web::Data<PgPool>,
    body: web::Json<SessionEventRequest>,
) -> Result<HttpResponse, ApiError> {
    let Some((event_type, message)) = ALLOWED_EVENTS
        .iter()
        .find(|(name, _)| *name == body.event_type)
        .copied()
    else {
        return Err(ApiError::BadRequest("Unknown session event type".into()));
    };

    // Stops a caller logging noise against rooms they have nothing to do with. Uses the
    // same policy as the sockets, so a revoked booking stops producing events too.
    if !room_access(pool.get_ref(), &claims, body.room_id)
        .await?
        .allowed()
    {
        return Err(ApiError::Forbidden(
            "You are not authorized for this room.".into(),
        ));
    }

    let mut details = json!({ "room_id": body.room_id });
    if let Some(doc_id) = body.document_id {
        details["document_id"] = json!(doc_id);
    }

    log_event(
        pool.get_ref(),
        LogEventParams {
            category: "session",
            event_type,
            severity: "info",
            actor_user_id: Some(claims.user_id),
            actor_npub: Some(&claims.sub),
            actor_role: Some(&claims.role),
            message,
            details: Some(details),
        },
    )
    .await;

    Ok(HttpResponse::Ok().json(json!({ "status": "ok" })))
}
