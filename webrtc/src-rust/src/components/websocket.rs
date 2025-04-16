use actix::*;
use actix_web::{web, App, HttpRequest, HttpResponse, HttpServer};
use actix_web_actors::ws;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use serde::{Deserialize, Serialize};
use serde_json::json;

// === WebRTC signaling messages ===
#[derive(Message)]
#[rtype(result = "()")]
pub struct RegisterSession {
    pub id: usize,
    pub addr: Recipient<WebRTCMessage>,
    pub room_id: String,
}

#[derive(Message)]
#[rtype(result = "()")]
pub struct UnregisterSession {
    pub id: usize,
    pub room_id: String,
}

#[derive(Message, Debug)]
#[rtype(result = "()")]
pub struct WebRTCMessage {
    pub sender_id: usize,
    pub room_id: String,
    pub content: String,
}

// === WebSocketManager Actor ===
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

        sessions.insert(msg.id, msg.addr.clone());
        rooms.entry(msg.room_id.clone()).or_default().insert(msg.id);

        // Notify existing users about the new peer
        for &user_id in rooms.get(&msg.room_id).unwrap() {
            if user_id != msg.id {
                if let Some(addr) = sessions.get(&user_id) {
                    let notification = json!({
                        "type": "new-peer",
                        "id": msg.id
                    });
                    addr.do_send(WebRTCMessage {
                        sender_id: msg.id,
                        room_id: msg.room_id.clone(),
                        content: notification.to_string(),
                    });
                }
            }
        }
    }
}

impl Handler<UnregisterSession> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: UnregisterSession, _: &mut Self::Context) {
        let mut rooms = self.rooms.lock().unwrap();
        let mut sessions = self.sessions.lock().unwrap();

        if let Some(users) = rooms.get_mut(&msg.room_id) {
            users.remove(&msg.id);
        }

        sessions.remove(&msg.id);
    }
}

impl Handler<WebRTCMessage> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: WebRTCMessage, _: &mut Self::Context) {
        let rooms = self.rooms.lock().unwrap();
        let sessions = self.sessions.lock().unwrap();

        if let Some(users) = rooms.get(&msg.room_id) {
            for &user_id in users {
                if user_id != msg.sender_id {
                    if let Some(addr) = sessions.get(&user_id) {
                        addr.do_send(WebRTCMessage {
                            sender_id: msg.sender_id,
                            room_id: msg.room_id.clone(),
                            content: msg.content.clone(),
                        });
                    }
                }
            }
        }
    }
}

// === WebSocket Session ===
pub struct WebSocketSession {
    pub id: usize,
    pub room_id: String,
    pub manager: Addr<WebSocketManager>,
}

impl Actor for WebSocketSession {
    type Context = ws::WebsocketContext<Self>;

    fn started(&mut self, ctx: &mut Self::Context) {
        let addr = ctx.address().recipient();
        self.manager.do_send(RegisterSession {
            id: self.id,
            room_id: self.room_id.clone(),
            addr,
        });
    }

    fn stopping(&mut self, _: &mut Self::Context) -> Running {
        self.manager.do_send(UnregisterSession {
            id: self.id,
            room_id: self.room_id.clone(),
        });
        Running::Stop
    }
}

impl Handler<WebRTCMessage> for WebSocketSession {
    type Result = ();

    fn handle(&mut self, msg: WebRTCMessage, ctx: &mut ws::WebsocketContext<Self>) {
        ctx.text(msg.content);
    }
}

impl StreamHandler<Result<ws::Message, ws::ProtocolError>> for WebSocketSession {
    fn handle(&mut self, msg: Result<ws::Message, ws::ProtocolError>, ctx: &mut Self::Context) {
        match msg {
            Ok(ws::Message::Text(text)) => {
                self.manager.do_send(WebRTCMessage {
                    sender_id: self.id,
                    room_id: self.room_id.clone(),
                    content: text.to_string(),
                });
            }
            Ok(ws::Message::Close(_)) => ctx.stop(),
            _ => {}
        }
    }
}

// === WebSocket Route ===
pub async fn ws_index(
    req: HttpRequest,
    stream: web::Payload,
    path: web::Path<(String,)>,
    manager: web::Data<Addr<WebSocketManager>>,
) -> HttpResponse {
    let id = rand::random::<usize>();
    let room_id = path.into_inner().0.clone();

    println!("🛜 WebSocket connection opened in room: {}", room_id);

    ws::start(
        WebSocketSession {
            id,
            room_id,
            manager: manager.get_ref().clone(),
        },
        &req,
        stream,
    )
    .unwrap()
}

// // ✅ Start Actix Web Server
// #[actix_web::main]
// async fn main() -> std::io::Result<()> {
//     let manager = WebSocketManager::new().start();

//     HttpServer::new(move || {
//         App::new()
//             .app_data(web::Data::new(manager.clone()))
//             .route("/ws", web::get().to(ws_index))
//     })
//     .bind("127.0.0.1:8080")?
//     .run()
//     .await
// }
