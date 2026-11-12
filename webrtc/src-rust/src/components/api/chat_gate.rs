//! Whether the caller may message a peer: `GET /api/chat/gate/{peer_npub}`.
//!
//! The pair rule lives in `chat_auth` (lawyer↔lawyer and lawyer↔client yes, client↔client never):
//! a refused pair answers 403 from `resolve_chat_peer`. Messages travel over Nostr relays, which
//! the server cannot stop, so both apps ask here and obey on send and receive. The pro bono gate
//! this once carried is gone; the response keeps its shape so installed apps still parse it.

use actix_web::{web, HttpResponse};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::PgPool;

use crate::components::authentication::chat_auth::resolve_chat_peer;
use crate::components::errors::ApiError;
use crate::components::structs::auth::Claims;

/// Every field but `can_send` is fixed: kept so apps built against the pro bono gate still parse.
#[derive(Debug, Serialize, PartialEq)]
pub struct ChatGateView {
    pub can_send: bool,
    pub silenced: bool,
    pub can_change: bool,
    pub pro_bono: bool,
    pub status: Option<String>,
    pub starts_at: Option<DateTime<Utc>>,
}

impl ChatGateView {
    fn open() -> Self {
        Self {
            can_send: true,
            silenced: false,
            can_change: false,
            pro_bono: false,
            status: None,
            starts_at: None,
        }
    }
}

pub async fn get_chat_gate(
    claims: Claims,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> Result<HttpResponse, ApiError> {
    resolve_chat_peer(pool.get_ref(), claims.user_id, &path.into_inner()).await?;
    Ok(HttpResponse::Ok().json(ChatGateView::open()))
}
