//! WebSocket chat actor: 1:1 client<->lawyer direct messages.
//!
//! Replaces the Nostr NIP-04 DM path. Each connection is scoped to a single
//! conversation (resolved at upgrade from the peer's npub). Inbound messages are
//! encrypted at rest (`services::message_crypto`) and persisted to Postgres before
//! being echoed to the sender and pushed to any live recipient sockets. Recent
//! history is replayed on connect.
//!
//! Modeled on `websockets::video_conference` (manager + per-session actor, 20s/45s
//! heartbeat). Auth happens at the HTTP upgrade via a `?token=` access JWT, because
//! browsers cannot set the `Authorization` header on `new WebSocket(...)`.
//!
//! NOTE (security): the access token rides in the URL query string, which can leak
//! into proxy/access logs. Acceptable for v1 given the short access-token TTL; the
//! intended hardening is a single-use, short-lived WS ticket endpoint
//! (`POST /api/chat/ws-ticket`) following the in-memory `ChallengeStore` pattern.

use actix::{
    Actor, ActorContext, ActorFutureExt, Addr, AsyncContext, Context, Handler, Message, Recipient,
    StreamHandler, WrapFuture,
};
use actix_web::{web, HttpRequest, HttpResponse};
use actix_web_actors::ws;
use serde::Deserialize;
use serde_json::json;
use std::collections::HashMap;
use std::time::{Duration, Instant};
use tracing::{error, info, warn};

use sqlx::PgPool;

use crate::components::api::chat::get_or_create_conversation;
use crate::components::authentication::chat_auth::chat_access_allowed;
use crate::components::authentication::global_auth::decode_access_token;
use crate::components::services::message_crypto::{self, ChatKey, ENC_VERSION};

/// Server-to-client ping cadence (browsers auto-respond to Ping frames).
const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(20);
/// Close the connection if no Pong arrives within this window.
const CLIENT_TIMEOUT: Duration = Duration::from_secs(45);
/// Maximum accepted message body size (bytes).
const MAX_MESSAGE_LEN: usize = 8 * 1024;
/// Number of recent messages replayed on connect.
const HISTORY_LIMIT: i64 = 50;

// ---------------------------------------------------------------------------
// Manager actor
// ---------------------------------------------------------------------------

/// A single live socket belonging to a user, scoped to one conversation.
struct RegEntry {
    addr: Recipient<ChatOut>,
    conversation_id: i64,
}

/// Tracks live chat sockets so inbound messages can be pushed to the recipient
/// (and the sender's other tabs/devices). Actix actor handlers run single-threaded,
/// so plain maps need no locking.
pub struct ChatManager {
    /// user_id -> (session_id -> live socket).
    sessions: HashMap<i32, HashMap<u64, RegEntry>>,
    db_pool: PgPool,
    key: ChatKey,
}

impl ChatManager {
    pub fn new(db_pool: PgPool, key: ChatKey) -> Self {
        Self {
            sessions: HashMap::new(),
            db_pool,
            key,
        }
    }
}

impl Actor for ChatManager {
    type Context = Context<Self>;
}

/// Registers a live socket with the manager.
#[derive(Message)]
#[rtype(result = "()")]
struct RegisterSession {
    user_id: i32,
    session_id: u64,
    conversation_id: i64,
    addr: Recipient<ChatOut>,
}

/// Removes a socket when it disconnects.
#[derive(Message)]
#[rtype(result = "()")]
struct UnregisterSession {
    user_id: i32,
    session_id: u64,
}

/// A frame to write to a connected socket.
#[derive(Message, Clone)]
#[rtype(result = "()")]
pub struct ChatOut(pub String);

/// Routes a persisted message to the recipient and the sender's other sockets.
///
/// Public so REST handlers (e.g. fire-and-forget booking notifications that
/// persist a message without holding a socket) can push it to any live sockets.
#[derive(Message)]
#[rtype(result = "()")]
pub struct DeliverMessage {
    pub conversation_id: i64,
    pub sender_user_id: i32,
    pub recipient_user_id: i32,
    /// The originating socket already echoed locally; skip it here. `None` when
    /// the message did not originate from a socket (REST send).
    pub exclude_session: Option<u64>,
    pub message_id: i64,
    pub payload: String,
}

impl Handler<RegisterSession> for ChatManager {
    type Result = ();
    fn handle(&mut self, msg: RegisterSession, _: &mut Self::Context) {
        self.sessions.entry(msg.user_id).or_default().insert(
            msg.session_id,
            RegEntry {
                addr: msg.addr,
                conversation_id: msg.conversation_id,
            },
        );
        info!(
            user_id = msg.user_id,
            conversation_id = msg.conversation_id,
            "[chat-ws] session registered"
        );
    }
}

impl Handler<UnregisterSession> for ChatManager {
    type Result = ();
    fn handle(&mut self, msg: UnregisterSession, _: &mut Self::Context) {
        if let Some(map) = self.sessions.get_mut(&msg.user_id) {
            map.remove(&msg.session_id);
            if map.is_empty() {
                self.sessions.remove(&msg.user_id);
            }
        }
        info!(user_id = msg.user_id, "[chat-ws] session unregistered");
    }
}

impl Handler<DeliverMessage> for ChatManager {
    type Result = ();
    fn handle(&mut self, msg: DeliverMessage, _: &mut Self::Context) {
        let mut delivered_to_recipient = false;
        // Sender and recipient are always distinct (self-DM is rejected at upgrade).
        for uid in [msg.sender_user_id, msg.recipient_user_id] {
            if let Some(map) = self.sessions.get(&uid) {
                for (sid, entry) in map.iter() {
                    if Some(*sid) == msg.exclude_session
                        || entry.conversation_id != msg.conversation_id
                    {
                        continue;
                    }
                    let _ = entry.addr.do_send(ChatOut(msg.payload.clone()));
                    if uid == msg.recipient_user_id {
                        delivered_to_recipient = true;
                    }
                }
            }
        }

        // Best-effort delivery receipt once the message reached a live recipient socket.
        if delivered_to_recipient {
            let pool = self.db_pool.clone();
            let mid = msg.message_id;
            actix_web::rt::spawn(async move {
                if let Err(e) = sqlx::query!(
                    "UPDATE chat_messages SET delivered_at = NOW() WHERE id = $1 AND delivered_at IS NULL",
                    mid
                )
                .execute(&pool)
                .await
                {
                    warn!(error = ?e, message_id = mid, "[chat-ws] failed to mark delivered");
                }
            });
        }
    }
}

// ---------------------------------------------------------------------------
// Per-connection session actor
// ---------------------------------------------------------------------------

struct ChatSession {
    session_id: u64,
    user_id: i32,
    peer_user_id: i32,
    conversation_id: i64,
    manager: Addr<ChatManager>,
    db_pool: PgPool,
    key: ChatKey,
    hb: Instant,
}

impl Actor for ChatSession {
    type Context = ws::WebsocketContext<Self>;

    fn started(&mut self, ctx: &mut Self::Context) {
        self.manager.do_send(RegisterSession {
            user_id: self.user_id,
            session_id: self.session_id,
            conversation_id: self.conversation_id,
            addr: ctx.address().recipient(),
        });

        ctx.run_interval(HEARTBEAT_INTERVAL, |act, ctx| {
            if Instant::now().duration_since(act.hb) > CLIENT_TIMEOUT {
                warn!(
                    user_id = act.user_id,
                    conversation_id = act.conversation_id,
                    "[chat-ws] heartbeat timeout, closing"
                );
                ctx.stop();
                return;
            }
            ctx.ping(b"");
        });

        self.load_history(ctx);
    }

    fn stopping(&mut self, _: &mut Self::Context) -> actix::Running {
        self.manager.do_send(UnregisterSession {
            user_id: self.user_id,
            session_id: self.session_id,
        });
        actix::Running::Stop
    }
}

impl ChatSession {
    /// Loads the most recent messages for the conversation, decrypts them, and
    /// sends a single `history` frame to this socket.
    fn load_history(&self, ctx: &mut ws::WebsocketContext<Self>) {
        let pool = self.db_pool.clone();
        let conv = self.conversation_id;
        let fut = async move {
            sqlx::query!(
                r#"
                SELECT id, sender_user_id, recipient_user_id,
                       content_ciphertext, content_nonce, enc_version,
                       created_at, delivered_at, read_at
                FROM chat_messages
                WHERE conversation_id = $1
                ORDER BY created_at DESC, id DESC
                LIMIT $2
                "#,
                conv,
                HISTORY_LIMIT
            )
            .fetch_all(&pool)
            .await
        }
        .into_actor(self)
        .map(move |res, act, ctx| match res {
            Ok(rows) => {
                let mut messages: Vec<_> = rows
                    .into_iter()
                    .map(|r| {
                        let body = message_crypto::decrypt_message(
                            &act.key.0,
                            &r.content_ciphertext,
                            &r.content_nonce,
                            r.enc_version,
                        )
                        .unwrap_or_else(|_| "[unable to decrypt message]".to_string());
                        json!({
                            "id": r.id,
                            "conversation_id": conv,
                            "sender_user_id": r.sender_user_id,
                            "recipient_user_id": r.recipient_user_id,
                            "body": body,
                            "created_at": r.created_at.to_rfc3339(),
                            "delivered_at": r.delivered_at.map(|t| t.to_rfc3339()),
                            "read_at": r.read_at.map(|t| t.to_rfc3339()),
                        })
                    })
                    .collect();
                messages.reverse(); // oldest-first for display
                ctx.text(json!({ "type": "history", "messages": messages }).to_string());
            }
            Err(e) => {
                error!(error = ?e, conversation_id = conv, "[chat-ws] failed to load history");
                ctx.text(json!({ "type": "error", "code": "HISTORY_LOAD_FAILED" }).to_string());
            }
        });
        ctx.spawn(fut);
    }

    /// Encrypts, persists, echoes, and routes an inbound chat message.
    fn handle_incoming(&self, body: String, ctx: &mut ws::WebsocketContext<Self>) {
        let trimmed = body.trim();
        if trimmed.is_empty() {
            return;
        }
        if body.len() > MAX_MESSAGE_LEN {
            ctx.text(json!({ "type": "error", "code": "MESSAGE_TOO_LONG" }).to_string());
            return;
        }

        let (ciphertext, nonce) = match message_crypto::encrypt_message(&self.key.0, &body) {
            Ok(pair) => pair,
            Err(e) => {
                error!(error = ?e, "[chat-ws] encryption failed");
                ctx.text(json!({ "type": "error", "code": "ENCRYPT_FAILED" }).to_string());
                return;
            }
        };

        let pool = self.db_pool.clone();
        let conv = self.conversation_id;
        let sender = self.user_id;
        let recipient = self.peer_user_id;
        let session_id = self.session_id;

        let fut = async move {
            let rec = sqlx::query!(
                r#"
                INSERT INTO chat_messages
                    (conversation_id, sender_user_id, recipient_user_id,
                     content_ciphertext, content_nonce, enc_version)
                VALUES ($1, $2, $3, $4, $5, $6)
                RETURNING id, created_at
                "#,
                conv,
                sender,
                recipient,
                ciphertext,
                nonce,
                ENC_VERSION
            )
            .fetch_one(&pool)
            .await?;

            sqlx::query!(
                "UPDATE conversations SET last_message_at = $1 WHERE id = $2",
                rec.created_at,
                conv
            )
            .execute(&pool)
            .await?;

            Ok::<(i64, chrono::DateTime<chrono::Utc>), sqlx::Error>((rec.id, rec.created_at))
        }
        .into_actor(self)
        .map(move |res, act, ctx| match res {
            Ok((id, created_at)) => {
                let payload = json!({
                    "type": "message",
                    "id": id,
                    "conversation_id": conv,
                    "sender_user_id": sender,
                    "recipient_user_id": recipient,
                    "body": body,
                    "created_at": created_at.to_rfc3339(),
                })
                .to_string();
                // Echo to this socket immediately; route to peer + sender's other tabs.
                ctx.text(payload.clone());
                act.manager.do_send(DeliverMessage {
                    conversation_id: conv,
                    sender_user_id: sender,
                    recipient_user_id: recipient,
                    exclude_session: Some(session_id),
                    message_id: id,
                    payload,
                });
            }
            Err(e) => {
                error!(error = ?e, conversation_id = conv, "[chat-ws] failed to persist message");
                ctx.text(json!({ "type": "error", "code": "SEND_FAILED" }).to_string());
            }
        });
        ctx.spawn(fut);
    }
}

#[derive(Deserialize)]
struct IncomingMessage {
    body: String,
}

impl StreamHandler<Result<ws::Message, ws::ProtocolError>> for ChatSession {
    fn handle(&mut self, msg: Result<ws::Message, ws::ProtocolError>, ctx: &mut Self::Context) {
        match msg {
            Ok(ws::Message::Ping(bytes)) => {
                self.hb = Instant::now();
                ctx.pong(&bytes);
            }
            Ok(ws::Message::Pong(_)) => {
                self.hb = Instant::now();
            }
            Ok(ws::Message::Close(reason)) => {
                ctx.close(reason);
                ctx.stop();
            }
            Ok(ws::Message::Text(text)) => {
                let msg_type = serde_json::from_str::<serde_json::Value>(&text)
                    .ok()
                    .and_then(|v| v["type"].as_str().map(|s| s.to_string()))
                    .unwrap_or_default();

                match msg_type.as_str() {
                    "message" => {
                        if let Ok(parsed) = serde_json::from_str::<IncomingMessage>(&text) {
                            self.handle_incoming(parsed.body, ctx);
                        } else {
                            ctx.text(json!({ "type": "error", "code": "BAD_MESSAGE" }).to_string());
                        }
                    }
                    other => {
                        warn!(
                            msg_type = other,
                            "[chat-ws] ignoring unsupported message type"
                        );
                    }
                }
            }
            _ => {}
        }
    }
}

impl Handler<ChatOut> for ChatSession {
    type Result = ();
    fn handle(&mut self, msg: ChatOut, ctx: &mut ws::WebsocketContext<Self>) {
        ctx.text(msg.0);
    }
}

// ---------------------------------------------------------------------------
// HTTP upgrade handler
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct TokenQuery {
    token: String,
}

/// GET /ws/dm/{peer_npub}?token=<access_jwt>
///
/// Authenticates via the access token, resolves the peer by npub, gets/creates
/// the conversation, then upgrades to a `ChatSession`. A distinct `dm` path
/// segment keeps this off the `/ws/{room_id}` video matcher.
pub async fn ws_dm(
    req: HttpRequest,
    stream: web::Payload,
    path: web::Path<String>,
    query: web::Query<TokenQuery>,
    manager: web::Data<Addr<ChatManager>>,
    pool: web::Data<PgPool>,
    key: web::Data<ChatKey>,
) -> HttpResponse {
    let peer_npub = path.into_inner();

    let claims = match decode_access_token(&query.token) {
        Ok(c) => c,
        Err(e) => {
            warn!(error = ?e, "[chat-ws] websocket rejected: invalid token");
            return HttpResponse::Unauthorized().json(json!({
                "error": "Invalid or expired token.", "code": "INVALID_TOKEN"
            }));
        }
    };
    if claims.token_type != "access" {
        return HttpResponse::Unauthorized().json(json!({
            "error": "Access token required.", "code": "WRONG_TOKEN_TYPE"
        }));
    }

    // Same policy the /api/chat scope enforces via `require_chat_participant`, applied
    // inline because this route is registered at the App root and upgrades the connection
    // itself. Gating only the REST paths would be theater — a rejected lawyer blocked from
    // POST /api/chat/send can otherwise just open this socket and send over it.
    match chat_access_allowed(pool.get_ref(), &claims).await {
        Ok(true) => {}
        Ok(false) => {
            warn!(user_id = claims.user_id, role = %claims.role, "[chat-ws] websocket rejected: chat access denied");
            return HttpResponse::Forbidden().json(json!({
                "error": "You are not authorized to use chat.", "code": "CHAT_ACCESS_DENIED"
            }));
        }
        Err(e) => {
            error!(error = ?e, user_id = claims.user_id, "[chat-ws] chat access check failed");
            return HttpResponse::InternalServerError().json(json!({
                "error": "Could not verify chat access.", "code": "DB_ERROR"
            }));
        }
    }

    let my_user_id = claims.user_id;

    let peer = sqlx::query!("SELECT id FROM users WHERE npub = $1", peer_npub)
        .fetch_optional(pool.get_ref())
        .await;
    let peer_id = match peer {
        Ok(Some(r)) => r.id,
        Ok(None) => {
            return HttpResponse::NotFound().json(json!({
                "error": "No user with that npub.", "code": "PEER_NOT_FOUND"
            }))
        }
        Err(e) => {
            error!(error = ?e, "[chat-ws] peer lookup failed");
            return HttpResponse::InternalServerError().json(json!({
                "error": "Could not resolve peer.", "code": "DB_ERROR"
            }));
        }
    };

    if peer_id == my_user_id {
        return HttpResponse::BadRequest().json(json!({
            "error": "Cannot open a conversation with yourself.", "code": "SELF_CONVERSATION"
        }));
    }

    let conversation_id =
        match get_or_create_conversation(pool.get_ref(), my_user_id, peer_id).await {
            Ok(id) => id,
            Err(e) => {
                error!(error = ?e, "[chat-ws] conversation get/create failed");
                return HttpResponse::InternalServerError().json(json!({
                    "error": "Could not open conversation.", "code": "DB_ERROR"
                }));
            }
        };

    let session_id = rand::random::<u64>();
    info!(
        user_id = my_user_id,
        peer_id, conversation_id, "[chat-ws] establishing connection"
    );

    match ws::start(
        ChatSession {
            session_id,
            user_id: my_user_id,
            peer_user_id: peer_id,
            conversation_id,
            manager: manager.get_ref().clone(),
            db_pool: pool.get_ref().clone(),
            key: key.get_ref().clone(),
            hb: Instant::now(),
        },
        &req,
        stream,
    ) {
        Ok(resp) => resp,
        Err(e) => {
            error!(error = ?e, "[chat-ws] websocket start failed");
            HttpResponse::InternalServerError().finish()
        }
    }
}
