use std::vec;   
use actix_web::{web, App, HttpServer};
use actix_cors::Cors;

mod components;
mod structs;

use crate::components::Api::handle_chat;

#[actix_web::main]
async fn main() -> std::io::Result<()> {
    HttpServer::new(|| {
        let cors = Cors::default()
            .allow_any_origin()
            // .allowed_origin("http://127.0.0.1:5173")
            .allowed_methods(vec!["GET", "POST"])
            .allowed_headers(vec!["Content-Type"]);

        App::new()
            .wrap(cors) // 🔥 Enable CORS
            .route("/chat", web::post().to(handle_chat)) // Chat API
    })
    .bind(("127.0.0.1", 6969))?
    .run()
    .await
}