use actix::{Actor, Addr, StreamHandler, AsyncContext, Handler, Message, Context, Recipient};
use actix_web::{web, App, HttpRequest, HttpResponse, HttpServer};
use actix_web_actors::ws;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use actix::prelude::*;

// ✅ WebRTC signaling message type
#[derive(Clone, Message, Debug)]
#[rtype(result = "()")]
pub struct WebRTCMessage {
    pub sender_id: usize,
    pub room_id: String,
    pub content: String,
}

// ✅ Registration message
#[derive(Message)]
#[rtype(result = "()")]
pub struct RegisterSession {
    pub id: usize,
    pub addr: Recipient<WebRTCMessage>,
    pub room_id: String,
}

// ✅ Unregister message
#[derive(Message)]
#[rtype(result = "()")]
pub struct UnregisterSession {
    pub id: usize,
    pub room_id: String,
}

// ✅ WebSocket Manager
pub struct WebSocketManager {
    sessions: Arc<Mutex<HashMap<usize, Recipient<WebRTCMessage>>>>,
    rooms: Arc<Mutex<HashMap<String, HashSet<usize>>>>,
}

impl WebSocketManager {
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

impl Handler<RegisterSession> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: RegisterSession, _: &mut Self::Context) {
        let mut sessions = self.sessions.lock().unwrap();
        let mut rooms = self.rooms.lock().unwrap();

        sessions.insert(msg.id, msg.addr);
        rooms.entry(msg.room_id.clone())
            .or_insert_with(HashSet::new)
            .insert(msg.id);
    }
}

impl Handler<UnregisterSession> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: UnregisterSession, _: &mut Self::Context) {
        let mut sessions = self.sessions.lock().unwrap();
        let mut rooms = self.rooms.lock().unwrap();

        sessions.remove(&msg.id);
        if let Some(room) = rooms.get_mut(&msg.room_id) {
            room.remove(&msg.id);
            if room.is_empty() {
                rooms.remove(&msg.room_id);
            }
        }
    }
}

impl Handler<WebRTCMessage> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: WebRTCMessage, _: &mut Self::Context) {
        let sessions = self.sessions.lock().unwrap();
        let rooms = self.rooms.lock().unwrap();

        if let Some(user_ids) = rooms.get(&msg.room_id) {
            for &uid in user_ids {
                if uid != msg.sender_id {
                    if let Some(recipient) = sessions.get(&uid) {
                        let _ = recipient.try_send(msg.clone());
                    }
                }
            }
        }
    }
}

// ✅ WebSocketSession
pub struct WebSocketSession {
    pub id: usize,
    pub manager: Addr<WebSocketManager>,
    pub room_id: String,
}

impl Actor for WebSocketSession {
    type Context = ws::WebsocketContext<Self>;

    fn started(&mut self, ctx: &mut Self::Context) {
        let addr = ctx.address().recipient();
        self.manager.do_send(RegisterSession {
            id: self.id,
            addr,
            room_id: self.room_id.clone(),
        });
    }

    fn stopping(&mut self, _: &mut Self::Context) -> actix::Running {
        self.manager.do_send(UnregisterSession {
            id: self.id,
            room_id: self.room_id.clone(),
        });
        actix::Running::Stop
    }
}

impl StreamHandler<Result<ws::Message, ws::ProtocolError>> for WebSocketSession {
    fn handle(&mut self, msg: Result<ws::Message, ws::ProtocolError>, _: &mut Self::Context) {
        if let Ok(ws::Message::Text(text)) = msg {
            self.manager.do_send(WebRTCMessage {
                sender_id: self.id,
                room_id: self.room_id.clone(),
                content: text.to_string(),
            });
        }
    }
}

impl Handler<WebRTCMessage> for WebSocketSession {
    type Result = ();

    fn handle(&mut self, msg: WebRTCMessage, ctx: &mut ws::WebsocketContext<Self>) {
        ctx.text(msg.content);
    }
}

// ✅ WebSocket route handler
pub async fn ws_index(
    req: HttpRequest,
    stream: web::Payload,
    path: web::Path<(String,)>,
    manager: web::Data<Addr<WebSocketManager>>,
) -> HttpResponse {
    let id = rand::random::<usize>();
    let (room_id,) = path.into_inner();

    println!("🧩 New WebSocket connection: user={} room={}", id, room_id);

    ws::start(
        WebSocketSession {
            id,
            manager: manager.get_ref().clone(),
            room_id,
        },
        &req,
        stream,
    )
    .unwrap()
}

// // ✅ Server entrypoint
// #[actix_web::main]
// async fn main() -> std::io::Result<()> {
//     let manager = WebSocketManager::new().start();

//     HttpServer::new(move || {
//         App::new()
//             .app_data(web::Data::new(manager.clone()))
//             .route("/ws/{room_id}", web::get().to(ws_route))
//     })
//     .bind("127.0.0.1:8080")?
//     .run()
//     .await
// }
