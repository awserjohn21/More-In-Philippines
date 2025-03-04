use actix_web::{HttpResponse, HttpServer, web, HttpRequest, Responder, get};
use actix::{Actor, StreamHandler};
use actix_web_actors::ws;

struct WebSocketSession;

impl Actor for WebSocketSession {
    type Context = ws::WebsocketContext<Self>;
}

impl StreamHandler<Result<ws::Message, ws::ProtocolError>> for WebSocketSession {
    fn handle(&mut self, msg: Result<ws::Message, ws::ProtocolError>, ctx: &mut Self::Context) {
        if let Ok(ws::Message::Text(text)) = msg {
            ctx.text(text);
        }
    }
}

#[get("/ws")]
pub async fn websocket_handler(req: HttpRequest, stream: web::Payload) -> HttpResponse {
    ws::start(WebSocketSession, &req, stream).unwrap_or_else(|_| HttpResponse::InternalServerError().finish())
}
