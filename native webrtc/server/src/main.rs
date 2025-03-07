use actix::{Actor, ActorContext, StreamHandler, Addr, Handler, Message, AsyncContext, Context};
use actix_web::{get, web, App, HttpRequest, HttpServer, Responder};
use actix_web_actors::ws;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use uuid::Uuid;

// WebSocket session struct
struct WebSocketSession {
    id: String,
    role: String,
    server: Addr<WebSocketServer>,
}

impl Actor for WebSocketSession {
    type Context = ws::WebsocketContext<Self>;

    fn started(&mut self, ctx: &mut Self::Context) {
        println!("➡️  Session started for {} with id {}", self.role, self.id);
        self.server.do_send(Connect {
            id: self.id.clone(),
            role: self.role.clone(),
            addr: ctx.address(),
        });
    }

    fn stopping(&mut self, _: &mut Self::Context) -> actix::Running {
        println!("➡️  Session stopping for id {}", self.id);
        self.server.do_send(Disconnect { id: self.id.clone() });
        actix::Running::Stop
    }
}

impl StreamHandler<Result<ws::Message, ws::ProtocolError>> for WebSocketSession {
    fn handle(&mut self, msg: Result<ws::Message, ws::ProtocolError>, ctx: &mut Self::Context) {
        match msg {
            Ok(ws::Message::Text(text)) => {
                println!("📩 Received message from {} (id {}): {}", self.role, self.id, text);
                if text.starts_with("answer:") {
                    let sdp = text.replace("ANSWER:", "");
                    println!("📤 Sending AnswerMessage from {} to User1", self.role);
                    self.server.do_send(AnswerMessage {
                        from_id: self.id.clone(),
                        to_role: "User1".to_string(), // Assuming User1 should receive it
                        sdp,
                    });
                }
                 else {
                    self.server.do_send(ClientMessage {
                        id: self.id.clone(),
                        role: self.role.clone(),
                        message: text.to_string(),
                    });
                }
            }
            _ => {}
        }
    }
}


impl Handler<ClientMessage> for WebSocketSession {
    type Result = (); 
    fn handle(&mut self, msg: ClientMessage, ctx: &mut Self::Context) {
        ctx.text(msg.message);
    }
}

impl Handler<AnswerMessage> for WebSocketSession {
    type Result = (); 
    fn handle(&mut self, msg: AnswerMessage, ctx: &mut Self::Context) {
        ctx.text(msg.sdp);
    }
}

#[derive(Message)]
#[rtype(result = "()")]
struct Connect {
    id: String,
    role: String,
    addr: Addr<WebSocketSession>,
}

#[derive(Message)]
#[rtype(result = "()")]
struct Disconnect {
    id: String,
}

#[derive(Message)]
#[rtype(result = "()")]
struct ClientMessage {
    id: String,
    role: String,
    message: String,
}

#[derive(Message)]
#[rtype(result = "()")]
struct AnswerMessage {
    from_id: String,
    to_role: String,
    sdp: String,
}

struct WebSocketServer {
    clients: Arc<Mutex<HashMap<String, Addr<WebSocketSession>>>>,
    roles: Arc<Mutex<HashMap<String, String>>>,
}

impl Actor for WebSocketServer {
    type Context = Context<Self>;
}

impl Handler<Connect> for WebSocketServer {
    type Result = (); 
    fn handle(&mut self, msg: Connect, _: &mut Self::Context) {
        let mut clients = self.clients.lock().unwrap();
        clients.insert(msg.id.clone(), msg.addr);
        let mut roles = self.roles.lock().unwrap();
        roles.insert(msg.role.clone(), msg.id.clone());
    }
}

impl Handler<Disconnect> for WebSocketServer {
    type Result = (); 
    fn handle(&mut self, msg: Disconnect, _: &mut Self::Context) {
        let mut clients = self.clients.lock().unwrap();
        clients.remove(&msg.id);
        let mut roles = self.roles.lock().unwrap();
        roles.retain(|_, v| v != &msg.id);
    }
}

impl Handler<ClientMessage> for WebSocketServer {
    type Result = (); 
    fn handle(&mut self, msg: ClientMessage, _: &mut Self::Context) {
        let target_role = if msg.role == "User1" { "User2" } else { "User1" };
        let roles = self.roles.lock().unwrap().clone();
        if let Some(target_id) = roles.get(target_role) {
            let clients = self.clients.lock().unwrap();
            if let Some(target_client) = clients.get(target_id) {
                target_client.do_send(ClientMessage {
                    id: msg.id,
                    role: msg.role,
                    message: msg.message,
                });
            }
        }
    }
}

impl Handler<AnswerMessage> for WebSocketServer {
    type Result = ();

    fn handle(&mut self, msg: AnswerMessage, _: &mut Self::Context) {
        println!("📤 Relaying answer from {} to {}", msg.from_id, msg.to_role);

        let roles = self.roles.lock().unwrap();
        if let Some(target_id) = roles.get(&msg.to_role){
            let clients = self.clients.lock().unwrap();
            if let Some(target_client) = clients.get(target_id) {
                println!("✅ Answer relayed to {} (id {})", msg.to_role, target_id);
                target_client.do_send(AnswerMessage {
                    from_id: msg.from_id,
                    to_role: msg.to_role.clone(),
                    sdp: msg.sdp.clone(),
                });
            } else {
                println!("❌ Target client {} not found!", msg.to_role);
            }
        } else {
            println!("❌ Role {} not found in server!", msg.to_role);
        }
    }
}


#[get("/ws/{sessionId}")]
async fn websocket_handler(
    req: HttpRequest,
    stream: web::Payload,
    srv: web::Data<Addr<WebSocketServer>>,
    path: web::Path<String>,
) -> impl Responder {
    let id = Uuid::new_v4().to_string();
    let role = path.into_inner();
    ws::start(WebSocketSession { id, role, server: srv.get_ref().clone() }, &req, stream)
}

#[actix_web::main]
async fn main() -> std::io::Result<()> {
    let server = WebSocketServer {
        clients: Arc::new(Mutex::new(HashMap::new())),
        roles: Arc::new(Mutex::new(HashMap::new())),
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
