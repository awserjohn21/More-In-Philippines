use actix::{Actor, Addr, StreamHandler, AsyncContext, Handler, Message, Context, Recipient};
use actix_web::{web, HttpRequest, HttpResponse};
use actix_web_actors::ws;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use serde::{Deserialize};
use serde_json::json;


// Top-level imports and actor declarations stay the same

/// Actor that manages WebSocket sessions and room memberships.
/// 
/// It maintains a map of peer IDs to their message recipients and tracks 
/// which peers are in which rooms to facilitate WebRTC signaling.
pub struct WebSocketManager {
    /// Active WebSocket sessions mapped by peer ID.
    sessions: Arc<Mutex<HashMap<String, Recipient<WebRTCMessage>>>>,
    /// Room memberships mapped by room ID.
    rooms: Arc<Mutex<HashMap<String, HashSet<String>>>>,
}

impl WebSocketManager {
    /// Creates a new manager with empty sessions and rooms.
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            rooms: Arc::new(Mutex::new(HashMap::new())),
        }
    }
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
        println!("Registering session {} to room {}", msg.id, msg.room_id);
        let mut sessions = self
            .sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut rooms = self
            .rooms
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        // Get existing peers BEFORE adding the new user
        let existing_peers: Vec<String> = rooms
            .get(&msg.room_id)
            .map(|room| room.iter().cloned().collect())
            .unwrap_or_default();

        // Now add the new session
        sessions.insert(msg.id.clone(), msg.addr.clone());
        rooms.entry(msg.room_id.clone()).or_insert_with(HashSet::new).insert(msg.id.clone());

        // 1. Notify existing peers about the NEW user
        for peer_id in existing_peers.iter() {
            if let Some(addr) = sessions.get(peer_id) {
                let content = json!({ "type": "new-user", "from": msg.id }).to_string();
                println!("Notifying existing peer {} about new user {}", peer_id, msg.id);
                let _ = addr.try_send(WebRTCMessage {
                    from: msg.id.clone(),
                    to: Some(peer_id.clone()),
                    room_id: msg.room_id.clone(),
                    content,
                });
            }
        }

        // 2. Notify the NEW user about all EXISTING peers
        for peer_id in existing_peers.iter() {
            let content = json!({ "type": "new-user", "from": peer_id }).to_string();
            println!("Notifying new user {} about existing peer {}", msg.id, peer_id);
            let _ = msg.addr.try_send(WebRTCMessage {
                from: peer_id.clone(),
                to: Some(msg.id.clone()),
                room_id: msg.room_id.clone(),
                content,
            });
        }
    }
}

impl Handler<UnregisterSession> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: UnregisterSession, _: &mut Self::Context) {
        println!("Unregistering session {} from room {}", msg.id, msg.room_id);
        self.sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .remove(&msg.id);
        if let Some(room) = self
            .rooms
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .get_mut(&msg.room_id)
        {
            room.remove(&msg.id);
        }
    }
}

impl Handler<WebRTCMessage> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: WebRTCMessage, _: &mut Self::Context) {
        let msg_clone = msg.clone();
        println!("Routing message from {} to {:?} in room {}", msg.from, msg.to, msg.room_id);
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
    peerId: String,
}

// WebSocket message handling
impl StreamHandler<Result<ws::Message, ws::ProtocolError>> for WebSocketSession {
    fn handle(&mut self, msg: Result<ws::Message, ws::ProtocolError>, ctx: &mut Self::Context) {
        if let Ok(ws::Message::Text(text)) = msg {
            println!("Received WebSocket text message: {}", text);

            if let Ok(join) = serde_json::from_str::<JoinMessage>(&text) {
                println!("Join message received: peerId = {}, room = {}", join.peerId, join.room);
                self.id = Some(join.peerId.clone());

                self.manager.do_send(RegisterSession {
                    id: join.peerId.clone(),
                    addr: ctx.address().recipient(),
                    room_id: join.room.clone(),
                });
                self.room_id = join.room;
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
        println!("Session {:?} sending message: {}", self.id, msg.content);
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
) -> HttpResponse {
    let (room_id,) = path.into_inner();
    println!("Establishing WebSocket connection in room {}", room_id);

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
