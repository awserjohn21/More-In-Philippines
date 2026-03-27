use actix::{Actor, Addr, StreamHandler, AsyncContext, Handler, Message, Context, Recipient, WrapFuture};
use actix_web::{web, HttpRequest, HttpResponse};
use actix_web_actors::ws;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use actix::ActorFutureExt;
use actix::ContextFutureSpawner;

/// Actor that manages chat sessions.
/// 
/// Maintains a registry of active chat sessions to facilitate message broadcasting.
pub struct ChatManager {
    /// Active chat sessions mapped by session ID.
    sessions: Arc<Mutex<HashMap<usize, Recipient<TextMessage>>>>,
}

impl ChatManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

// ✅ Fix: Implement Actor for ChatManager
impl Actor for ChatManager {
    type Context = Context<Self>;
}

/// Individual WebSocket session actor for a chat connection.
struct WebSocketSession {
    /// Unique ID for this chat session.
    id: usize,
    /// Address of the central `ChatManager`.
    manager: Addr<ChatManager>,
}

impl Actor for WebSocketSession {
    type Context = ws::WebsocketContext<Self>;

    fn started(&mut self, ctx: &mut Self::Context) {
        let addr = ctx.address().recipient();
        self.manager
            .send(RegisterSession { id: self.id, addr })
            .into_actor(self)
            .then(|_, _, _| actix::fut::ready(()))
            .wait(ctx);
    }

    fn stopping(&mut self, _: &mut Self::Context) -> actix::Running {
        self.manager.do_send(UnregisterSession { id: self.id });
        actix::Running::Stop
    }
}

/// Actix message to register a new chat session.
#[derive(Message)]
#[rtype(result = "()")]
struct RegisterSession {
    /// The unique session ID.
    id: usize,
    /// Recipient address for sending text messages to the session.
    addr: Recipient<TextMessage>,
}

/// Actix message to unregister a chat session.
#[derive(Message)]
#[rtype(result = "()")]
struct UnregisterSession {
    /// The unique session ID.
    id: usize,
}

/// Actix message containing a text message for broadcast.
#[derive(Message)]
#[rtype(result = "()")]
struct TextMessage(pub String);

// Implement handlers for ChatManager
impl Handler<RegisterSession> for ChatManager {
    type Result = ();

    fn handle(&mut self, msg: RegisterSession, _: &mut Self::Context) {
        self.sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .insert(msg.id, msg.addr);
    }
}

impl Handler<UnregisterSession> for ChatManager {
    type Result = ();

    fn handle(&mut self, msg: UnregisterSession, _: &mut Self::Context) {
        self.sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .remove(&msg.id);
    }
}

impl Handler<TextMessage> for ChatManager {
    type Result = ();

    fn handle(&mut self, msg: TextMessage, _: &mut Self::Context) {
        let sessions = self
            .sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        for (_id, addr) in sessions.iter() {
            let _ = addr.do_send(TextMessage(msg.0.clone()));
        }
    }
}

// Implement message handling in WebSocketSession
impl StreamHandler<Result<ws::Message, ws::ProtocolError>> for WebSocketSession {
    fn handle(&mut self, msg: Result<ws::Message, ws::ProtocolError>, ctx: &mut Self::Context) {
        if let Ok(ws::Message::Text(text)) = msg {
            println!("Received: {}", text);
            self.manager.do_send(TextMessage(text.to_string()));
        }
    }
}

impl Handler<TextMessage> for WebSocketSession {
    type Result = ();

    fn handle(&mut self, msg: TextMessage, ctx: &mut Self::Context) {
        ctx.text(msg.0);
    }
}

/// Actix-web handler for upgrading HTTP requests to chat WebSockets.
/// 
/// Randomly assigns a session ID and starts a `WebSocketSession`.
pub async fn ws_chat(
    req: HttpRequest,
    stream: web::Payload,
    manager: web::Data<Addr<ChatManager>>,
) -> HttpResponse {
    let id = rand::random::<usize>();
    ws::start(
        WebSocketSession {
            id,
            manager: manager.get_ref().clone(),
        },
        &req,
        stream,
    )
    .unwrap()
}

// #[actix_web::main]
// async fn main() -> std::io::Result<()> {
//     let manager = ChatManager::new().start();

//     HttpServer::new(move || {
//         App::new()
//             .app_data(web::Data::new(manager.clone()))
//             .route("/ws", web::get().to(ws_chat))
//     })
//     .bind("127.0.0.1:8080")?
//     .run()
//     .await
// }
