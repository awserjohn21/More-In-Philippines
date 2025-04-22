use actix::*;
use actix_web::{web, App, HttpRequest, HttpServer, Responder};
use actix_web_actors::ws;
use std::collections::{HashMap, HashSet};

type SocketAddr = usize;

struct WsSession {
    id: SocketAddr,
    addr: Addr<Server>,
}

impl Actor for WsSession {
    type Context = ws::WebsocketContext<Self>;

    fn started(&mut self, ctx: &mut Self::Context) {
        self.addr
            .send(Connect { id: self.id, addr: ctx.address() })
            .into_actor(self)
            .then(|_, _, _| fut::ready(()))
            .wait(ctx);
    }

    fn stopped(&mut self, _: &mut Self::Context) {
        self.addr.do_send(Disconnect { id: self.id });
    }
}

impl StreamHandler<Result<ws::Message, ws::ProtocolError>> for WsSession {
    fn handle(&mut self, msg: Result<ws::Message, ws::ProtocolError>, ctx: &mut Self::Context) {
        if let Ok(ws::Message::Text(text)) = msg {
            self.addr.do_send(ClientMessage {
                id: self.id,
                message: text.to_string(),
            });
        }
    }
}

// Define a custom message type to send WebSocket messages
#[derive(Message)]
#[rtype(result = "()")]
struct SendWsMessage(pub ws::Message);

// Implement the handler for `SendWsMessage` to send messages to the WebSocket client
impl Handler<SendWsMessage> for WsSession {
    type Result = ();

    fn handle(&mut self, msg: SendWsMessage, ctx: &mut Self::Context) {
        match msg.0 {
            ws::Message::Text(ref text) => {
                ctx.text(text.clone());
            }
            // Handle other types of messages if needed
            _ => {}
        }
    }
}

#[derive(Message)]
#[rtype(result = "()")]
struct Connect {
    id: SocketAddr,
    addr: Addr<WsSession>,
}

#[derive(Message)]
#[rtype(result = "()")]
struct Disconnect {
    id: SocketAddr,
}

#[derive(Message)]
#[rtype(result = "()")]
struct ClientMessage {
    id: SocketAddr,
    message: String,
}

pub struct Server {
    pub sessions: HashMap<SocketAddr, Addr<WsSession>>,
}

impl Server {
    pub fn new() -> Self {
        Server {
            sessions: HashMap::new(),
        }
    }
}

impl Actor for Server {
    type Context = Context<Self>;
}

impl Handler<Connect> for Server {
    type Result = ();

    fn handle(&mut self, msg: Connect, _: &mut Self::Context) {
        self.sessions.insert(msg.id, msg.addr);
        // Notify all others
        let msg_json = format!(r#"{{"type": "join", "id": {}}}"#, msg.id);
        for (id, addr) in &self.sessions {
            if *id != msg.id {
                addr.do_send(SendWsMessage(ws::Message::Text(msg_json.clone().into())));
            }
        }
    }
}

impl Handler<Disconnect> for Server {
    type Result = ();

    fn handle(&mut self, msg: Disconnect, _: &mut Self::Context) {
        self.sessions.remove(&msg.id);
        let msg_json = format!(r#"{{"type": "leave", "id": {}}}"#, msg.id);
        for addr in self.sessions.values() {
            addr.do_send(SendWsMessage(ws::Message::Text(msg_json.clone().into())));
        }
    }
}

impl Handler<ClientMessage> for Server {
    type Result = ();

    fn handle(&mut self, msg: ClientMessage, _: &mut Self::Context) {
        for (id, addr) in &self.sessions {
            if *id != msg.id {
                addr.do_send(SendWsMessage(ws::Message::Text(msg.message.clone().into())));
            }
        }
    }
}

pub async fn ws_index(
    req: HttpRequest,
    stream: web::Payload,
    srv: web::Data<Addr<Server>>,
) -> impl Responder {
    let id = rand::random::<usize>();
    let session = WsSession {
        id,
        addr: srv.get_ref().clone(),
    };
    ws::start(session, &req, stream)
}

// #[actix_web::main]
// async fn main() -> std::io::Result<()> {
    // let server = Server::new().start();

//     HttpServer::new(move || {
//         App::new()
//             .app_data(web::Data::new(server.clone()))
//             .route("/ws", web::get().to(ws_index))
//     })
//     .bind("0.0.0.0:8080")?
//     .run()
//     .await
// }
