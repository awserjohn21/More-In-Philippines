use actix::{Actor, Addr, StreamHandler, AsyncContext, Handler, Message, Context, Recipient};
use actix_web::{web, HttpRequest, HttpResponse};
use actix_web_actors::ws;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use serde::{Deserialize};
use serde_json::json;
use sqlx::PgPool;
use tracing::{error, info, warn};


// Top-level imports and actor declarations stay the same

/// Actor that manages WebSocket sessions and room memberships.
/// 
/// It maintains a map of peer IDs to their message recipients and tracks 
/// which peers are in which rooms to facilitate WebRTC signaling.
pub struct WebSocketManager {
    /// Active WebSocket sessions mapped by peer ID.
    sessions: Arc<Mutex<HashMap<String, Recipient<WebRTCMessage>>>>,
    /// Room memberships mapped by room ID and participant display name by peer ID.
    rooms: Arc<Mutex<HashMap<String, HashMap<String, String>>>>,
    /// Shared database pool used to persist denormalized live occupancy.
    db_pool: PgPool,
}

impl WebSocketManager {
    /// Creates a new manager with empty sessions and rooms.
    pub fn new(db_pool: PgPool) -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            rooms: Arc::new(Mutex::new(HashMap::new())),
            db_pool,
        }
    }
}

const MAX_ROOM_USERS: usize = 5;

fn parse_room_id(room_id: &str) -> Option<i32> {
    room_id.parse::<i32>().ok()
}

async fn sync_room_presence(pool: PgPool, room_id: &str, user_count: i32, source: &str) {
    let Some(room_id_i32) = parse_room_id(room_id) else {
        warn!(room_id, source, "[presence] failed to sync room count: invalid room id");
        return;
    };

    // Only update user_count — `active` is controlled by login/logout, not by call presence.
    let result = sqlx::query!(
        "UPDATE rooms SET user_count = $1 WHERE room_id = $2",
        user_count,
        room_id_i32
    )
    .execute(&pool)
    .await;

    match result {
        Ok(_) => info!(room_id = room_id_i32, user_count, source, "[presence] room occupancy synced"),
        Err(err) => error!(room_id = room_id_i32, user_count, source, error = %err, "[presence] failed syncing room occupancy"),
    }
}

/// Reconciles persisted room presence at server startup.
///
/// Since active websocket sessions start empty on fresh boot, persisted room
/// occupancy is reset so stale counts (for example false 5/5) are healed.
pub async fn reconcile_room_presence_on_startup(pool: &PgPool) -> Result<u64, sqlx::Error> {
    // Reset stale user counts only — preserve `active` which reflects lawyer login state.
    let result = sqlx::query!(
        "UPDATE rooms SET user_count = 0 WHERE user_count <> 0"
    )
    .execute(pool)
    .await?;

    let rows_affected = result.rows_affected();
    info!(rows_affected, "[presence] startup reconciliation complete");
    Ok(rows_affected)
}

impl Actor for WebSocketManager {
    type Context = Context<Self>;
}

/// Individual WebSocket session actor for a specific connection.
/// 
/// Manages the lifecycle of a single WebSocket connection and communicates 
/// with the `WebSocketManager` for signaling.
pub struct WebSocketSession {
    /// Peer ID assigned to this session.
    id: Option<String>, 
    /// Address of the central `WebSocketManager`.
    manager: Addr<WebSocketManager>,
    /// ID of the room this session belongs to.
    room_id: String,
}

impl Actor for WebSocketSession {
    type Context = ws::WebsocketContext<Self>;

    fn stopping(&mut self, _: &mut Self::Context) -> actix::Running {
        if let Some(ref id) = self.id {
            println!("Session {} stopping from room {}", id, self.room_id);
            self.manager.do_send(UnregisterSession {
                id: id.clone(),
                room_id: self.room_id.clone(),
            });
        }
        actix::Running::Stop
    }
}

/// Actix message to register a new session with the manager.
#[derive(Message)]
#[rtype(result = "()")]
pub struct RegisterSession {
    /// The unique peer ID.
    pub id: String,
    /// The recipient address to send messages back to the session.
    pub addr: Recipient<WebRTCMessage>,
    /// The room ID the session is joining.
    pub room_id: String,
    /// The human-readable display name sent by the client.
    pub display_name: String,
}

/// Actix message to unregister a session when it disconnects.
#[derive(Message)]
#[rtype(result = "()")]
pub struct UnregisterSession {
    /// The unique peer ID.
    pub id: String,
    /// The room ID the session is leaving.
    pub room_id: String,
}

/// Generic WebRTC signaling message.
#[derive(Clone, Message, Debug)]
#[rtype(result = "()")]
pub struct WebRTCMessage {
    /// Sender peer ID.
    pub from: String,
    /// Recipient peer ID (if None, typically treated as broadcast).
    pub to: Option<String>,
    /// Room context for the message.
    pub room_id: String,
    /// JSON content of the signal (offer, answer, candidate).
    pub content: String,
}

// Handlers for Manager
impl Handler<RegisterSession> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: RegisterSession, _: &mut Self::Context) {
        info!(peer_id = msg.id, room_id = msg.room_id, display_name = msg.display_name, "[presence] register session request");
        let mut sessions = self
            .sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut rooms = self
            .rooms
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        // Get existing peers BEFORE adding the new user
        let existing_peers: Vec<(String, String)> = rooms
            .get(&msg.room_id)
            .map(|room| room.iter().map(|(peer_id, display_name)| (peer_id.clone(), display_name.clone())).collect())
            .unwrap_or_default();

        if existing_peers.len() >= MAX_ROOM_USERS {
            warn!(peer_id = msg.id, room_id = msg.room_id, "[presence] registration rejected: room full");
            let _ = msg.addr.try_send(WebRTCMessage {
                from: "server".to_string(),
                to: Some(msg.id.clone()),
                room_id: msg.room_id.clone(),
                content: json!({ "type": "room-full", "message": "Room is full" }).to_string(),
            });
            return;
        }

        // Now add the new session
        sessions.insert(msg.id.clone(), msg.addr.clone());
        let room = rooms.entry(msg.room_id.clone()).or_insert_with(HashMap::new);
        room.insert(msg.id.clone(), msg.display_name.clone());
        let room_snapshot = room.clone();

        let new_count = room.len() as i32;
        let pool = self.db_pool.clone();
        let room_id_for_sync = msg.room_id.clone();
        actix_web::rt::spawn(async move {
            sync_room_presence(pool, &room_id_for_sync, new_count, "ws-register").await;
        });
        info!(peer_id = msg.id, room_id = msg.room_id, user_count = new_count, "[presence] session registered");

        // 1. Notify existing peers about the NEW user
        for (peer_id, _) in existing_peers.iter() {
            if let Some(addr) = sessions.get(peer_id) {
                let content = json!({ "type": "new-user", "from": msg.id, "displayName": msg.display_name }).to_string();
                let _ = addr.try_send(WebRTCMessage {
                    from: msg.id.clone(),
                    to: Some(peer_id.clone()),
                    room_id: msg.room_id.clone(),
                    content,
                });
            }
        }

        // 2. Notify the NEW user about all EXISTING peers
        for (peer_id, display_name) in existing_peers.iter() {
            let content = json!({ "type": "new-user", "from": peer_id, "displayName": display_name }).to_string();
            let _ = msg.addr.try_send(WebRTCMessage {
                from: peer_id.clone(),
                to: Some(msg.id.clone()),
                room_id: msg.room_id.clone(),
                content,
            });
        }

        // 3. Send authoritative room snapshot to every member to self-heal missed incremental events.
        for peer_id in room_snapshot.keys() {
            if let Some(addr) = sessions.get(peer_id) {
                let content = json!({
                    "type": "room-participants",
                    "participants": room_snapshot.clone(),
                })
                .to_string();
                let _ = addr.try_send(WebRTCMessage {
                    from: "server".to_string(),
                    to: Some(peer_id.clone()),
                    room_id: msg.room_id.clone(),
                    content,
                });
            }
        }
    }
}

impl Handler<UnregisterSession> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: UnregisterSession, _: &mut Self::Context) {
        info!(peer_id = msg.id, room_id = msg.room_id, "[presence] unregister session request");
        self.sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .remove(&msg.id);
        let sessions = self
            .sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        let mut rooms = self
            .rooms
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        let mut removed_name: Option<String> = None;
        let mut new_count = 0_i32;

        let mut room_snapshot_after_leave: Option<HashMap<String, String>> = None;

        if let Some(room) = rooms.get_mut(&msg.room_id) {
            removed_name = room.remove(&msg.id);
            new_count = room.len() as i32;

            let broadcast_name = removed_name
                .clone()
                .unwrap_or_else(|| "Participant".to_string());

            for peer_id in room.keys() {
                if let Some(addr) = sessions.get(peer_id) {
                    let _ = addr.try_send(WebRTCMessage {
                        from: msg.id.clone(),
                        to: Some(peer_id.clone()),
                        room_id: msg.room_id.clone(),
                        content: json!({ "type": "user-left", "from": msg.id, "displayName": broadcast_name }).to_string(),
                    });
                }
            }

            if room.is_empty() {
                rooms.remove(&msg.room_id);
            } else {
                room_snapshot_after_leave = Some(room.clone());
            }
        }

        if let Some(snapshot) = room_snapshot_after_leave {
            for peer_id in snapshot.keys() {
                if let Some(addr) = sessions.get(peer_id) {
                    let content = json!({
                        "type": "room-participants",
                        "participants": snapshot.clone(),
                    })
                    .to_string();
                    let _ = addr.try_send(WebRTCMessage {
                        from: "server".to_string(),
                        to: Some(peer_id.clone()),
                        room_id: msg.room_id.clone(),
                        content,
                    });
                }
            }
        }

        drop(rooms);
        drop(sessions);

        let pool = self.db_pool.clone();
        let room_id_for_sync = msg.room_id.clone();
        actix_web::rt::spawn(async move {
            sync_room_presence(pool, &room_id_for_sync, new_count, "ws-unregister").await;
        });

        info!(peer_id = msg.id, room_id = msg.room_id, display_name = removed_name.unwrap_or_else(|| "unknown".to_string()), user_count = new_count, "[presence] session unregistered");
    }
}

impl Handler<WebRTCMessage> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: WebRTCMessage, _: &mut Self::Context) {
        let msg_clone = msg.clone();
        info!(from = msg.from, to = ?msg.to, room_id = msg.room_id, "[ws] route message");
        if let Some(to_id) = msg.to {
            if let Some(addr) = self
                .sessions
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .get(&to_id)
            {
                let _ = addr.try_send(msg_clone);
            }
        }
    }
}

// Client message types
#[derive(Deserialize)]
struct ClientSignal {
    r#type: String,
    from: String,
    to: Option<String>,
    room_id: String,
    content: String,
}

#[derive(Deserialize)]
struct JoinMessage {
    r#type: String,
    room: String,
    #[serde(rename = "peerId")]
    peerId: String,
    #[serde(rename = "displayName")]
    display_name: Option<String>,
}

// WebSocket message handling
impl StreamHandler<Result<ws::Message, ws::ProtocolError>> for WebSocketSession {
    fn handle(&mut self, msg: Result<ws::Message, ws::ProtocolError>, ctx: &mut Self::Context) {
        if let Ok(ws::Message::Text(text)) = msg {
            info!(payload = %text, "[ws] received text message");

            if let Ok(join) = serde_json::from_str::<JoinMessage>(&text) {
                if join.r#type != "join" {
                    warn!(peer_id = join.peerId, room_id = join.room, message_type = join.r#type, "[ws] unsupported join-like message ignored");
                    return;
                }

                if join.room != self.room_id {
                    warn!(peer_id = join.peerId, claimed_room_id = join.room, socket_room_id = self.room_id, "[ws] join room mismatch, using socket room id");
                }

                let room_id = self.room_id.clone();

                let display_name = join
                    .display_name
                    .unwrap_or_else(|| "Participant".to_string());

                info!(peer_id = join.peerId, room_id = room_id, display_name, "[presence] join websocket message received");
                self.id = Some(join.peerId.clone());

                self.manager.do_send(RegisterSession {
                    id: join.peerId.clone(),
                    addr: ctx.address().recipient(),
                    room_id: room_id.clone(),
                    display_name,
                });
            } else if let Ok(parsed) = serde_json::from_str::<ClientSignal>(&text) {
                self.manager.do_send(WebRTCMessage {
                    from: parsed.from,
                    to: parsed.to,
                    room_id: parsed.room_id,
                    content: parsed.content,
                });
            }
        }
    }
}

impl Handler<WebRTCMessage> for WebSocketSession {
    type Result = ();

    fn handle(&mut self, msg: WebRTCMessage, ctx: &mut ws::WebsocketContext<Self>) {
        info!(session_id = ?self.id, payload = msg.content, "[ws] sending message to session");
        ctx.text(msg.content);
    }
}

/// Actix-web handler for upgrading HTTP requests to WebSockets.
/// 
/// Mounts at `/ws/{room_id}` and initializes a `WebSocketSession`.
pub async fn ws_index(
    req: HttpRequest,
    stream: web::Payload,
    path: web::Path<(String,)>,
    manager: web::Data<Addr<WebSocketManager>>,
    pool: web::Data<PgPool>,
) -> HttpResponse {
    let (room_id,) = path.into_inner();
    let Some(room_id_i32) = parse_room_id(&room_id) else {
        warn!(room_id, "[ws] websocket rejected due to invalid room id format");
        return HttpResponse::BadRequest().body("Invalid room ID");
    };

    let room_exists = sqlx::query!("SELECT room_id FROM rooms WHERE room_id = $1", room_id_i32)
        .fetch_optional(pool.get_ref())
        .await;

    match room_exists {
        Ok(Some(_)) => {}
        Ok(None) => {
            warn!(room_id = room_id_i32, "[ws] websocket rejected for missing room");
            return HttpResponse::NotFound().body("Room not found");
        }
        Err(err) => {
            error!(room_id = room_id_i32, error = %err, "[ws] websocket rejected due to room lookup failure");
            return HttpResponse::InternalServerError().body("Could not verify room");
        }
    }

    info!(room_id, "[ws] establishing websocket connection");

    match ws::start(
        WebSocketSession {
            id: None,
            manager: manager.get_ref().clone(),
            room_id,
        },
        &req,
        stream,
    ) {
        Ok(resp) => resp,
        Err(err) => {
            eprintln!("WebSocket start error: {:?}", err);
            HttpResponse::InternalServerError().finish()
        }
    }
}
