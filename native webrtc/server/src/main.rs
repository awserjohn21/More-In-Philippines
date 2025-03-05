use actix::{Actor, StreamHandler, Addr, Handler, Message, AsyncContext, Context};
use actix_web::{get, web, App, HttpRequest, HttpServer, Responder};
use actix_web_actors::ws;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

// WebSocket session struct
struct WebSocketSession {
    id: String,
    server: Addr<WebSocketServer>,
}

impl Actor for WebSocketSession {
    type Context = ws::WebsocketContext<Self>;

    fn started(&mut self, ctx: &mut Self::Context) {
        self.server.do_send(Connect {
            id: self.id.clone(),
            addr: ctx.address(),
        });
    }

    fn stopping(&mut self, _: &mut Self::Context) -> actix::Running {
        self.server.do_send(Disconnect {
            id: self.id.clone(),
        });
        actix::Running::Stop
    }
}

impl StreamHandler<Result<ws::Message, ws::ProtocolError>> for WebSocketSession {
    fn handle(&mut self, msg: Result<ws::Message, ws::ProtocolError>, _ctx: &mut Self::Context) {
        if let Ok(ws::Message::Text(text)) = msg {
            println!("📩 Received WebSocket message: {}", text);
            
            self.server.do_send(ClientMessage {
                id: self.id.clone(),
                message: text.to_string(),
            });
        }
    }
}

impl Handler<ClientMessage> for WebSocketSession {
    type Result = ();

    fn handle(&mut self, msg: ClientMessage, ctx: &mut Self::Context) {
        ctx.text(msg.message);
    }
}

// Structs for messages
#[derive(Message)]
#[rtype(result = "()")]
struct Connect {
    id: String,
    addr: Addr<WebSocketSession>,
}

#[derive(Message)]
#[rtype(result = "()")]
struct Disconnect {
    id: String,
}

#[derive(Message, Deserialize, Serialize, Debug)]
#[rtype(result = "()")]
struct WebRTCMessage {
    r#type: String,
    sdp: Option<String>,
    candidate: Option<String>,
    to: String,
}

#[derive(Message)]
#[rtype(result = "()")]
struct ClientMessage {
    id: String,
    message: String,
}

struct WebSocketServer {
    clients: Arc<Mutex<HashMap<String, Addr<WebSocketSession>>>>,
}

impl Actor for WebSocketServer {
    type Context = Context<Self>;
}

impl Handler<Connect> for WebSocketServer {
    type Result = ();

    fn handle(&mut self, msg: Connect, _: &mut Self::Context) {
        let mut clients = self.clients.lock().unwrap();
        clients.insert(msg.id.clone(), msg.addr);
        println!("✅ Client {} connected", msg.id);
    }
}

impl Handler<Disconnect> for WebSocketServer {
    type Result = ();

    fn handle(&mut self, msg: Disconnect, _: &mut Self::Context) {
        let mut clients = self.clients.lock().unwrap();
        clients.remove(&msg.id);
        println!("❌ Client {} disconnected", msg.id);
    }
}

impl Handler<ClientMessage> for WebSocketServer {
    type Result = ();

    fn handle(&mut self, msg: ClientMessage, _: &mut Self::Context) {
        let clients = self.clients.lock().unwrap();
        println!("📨 Received message from client {}: {}", msg.id, msg.message);

        // Parse WebRTC message
        if let Ok(webrtc_msg) = serde_json::from_str::<WebRTCMessage>(&msg.message) {
            println!("🔄 WebRTC message parsed: {:?}", webrtc_msg);

            // Find the recipient
            if let Some(recipient_ws) = clients.get(&webrtc_msg.to) {
                println!("📤 Forwarding message to {}", webrtc_msg.to);
                recipient_ws.do_send(ClientMessage {
                    id: msg.id.clone(),
                    message: msg.message.clone(),
                });
            } else {
                println!("⚠️ No recipient found for {}", webrtc_msg.to);
            }
        }
    }
}

// WebSocket handler
#[get("/ws/{id}")]
async fn websocket_handler(
    req: HttpRequest,
    stream: web::Payload,
    srv: web::Data<Addr<WebSocketServer>>,
    path: web::Path<String>, // Extract user ID from the path
) -> impl Responder {
    let id = path.into_inner(); // Use the provided user ID instead of a random one
    ws::start(WebSocketSession { id, server: srv.get_ref().clone() }, &req, stream)
}

#[actix_web::main]
async fn main() -> std::io::Result<()> {
    let server = WebSocketServer {
        clients: Arc::new(Mutex::new(HashMap::new())),
    }
    .start();

    HttpServer::new(move || {
        App::new()
            .app_data(web::Data::new(server.clone()))
            .service(websocket_handler)
    })
    .bind("0.0.0.0:3030")?
    .run()
    .await
}
