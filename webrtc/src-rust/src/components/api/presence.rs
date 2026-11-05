//! Tells the app a lawyer is online, so clients see "Join conference" on their card and the
//! lawyer hears of a client waiting in their room. If it fails, a lawyer who is online shows no
//! join button, or a waiting client goes unheard until the lawyer opens the room.
//! This runs when a lawyer's open app pings every minute, and when a lawyer reports that a
//! client's join button is missing or a waiting client was never announced.

use actix::Addr;
use actix_web::{web, HttpResponse};
use serde_json::json;
use sqlx::PgPool;
use tracing::error;

use crate::components::errors::ApiError;
use crate::components::structs::auth::Claims;
use crate::components::websockets::video_conference::{GetPendingKnocks, WebSocketManager};

/// POST /api/presence/heartbeat
///
/// Stamps the caller's room and answers who is waiting in its lobby, so the same ping that keeps
/// the lawyer online also carries the "client waiting" notice with no extra polling.
pub async fn lawyer_heartbeat(
    claims: Claims,
    pool: web::Data<PgPool>,
    manager: web::Data<Addr<WebSocketManager>>,
) -> Result<HttpResponse, ApiError> {
    sqlx::query("UPDATE rooms SET host_last_seen_at = now() WHERE room_id = $1")
        .bind(claims.user_id)
        .execute(pool.get_ref())
        .await
        .map_err(|e| {
            error!(error = ?e, user_id = claims.user_id, "[presence] heartbeat update failed");
            ApiError::Db(e)
        })?;

    let waiting = manager
        .send(GetPendingKnocks {
            room_id: claims.user_id.to_string(),
        })
        .await
        .map_err(|e| {
            error!(error = %e, "[presence] pending knock lookup failed");
            ApiError::Internal("Could not read waiting clients".into())
        })?;

    Ok(HttpResponse::Ok().json(json!({
        "waiting": waiting.into_iter().map(|display_name| json!({ "display_name": display_name })).collect::<Vec<_>>(),
    })))
}
