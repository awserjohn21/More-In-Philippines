use std::vec;   
use actix_web::{web, App, HttpServer};
use actix_cors::Cors;

mod api;
mod websocket;
use crate::api::session::create_session;
use crate::websocket::server::websocket_handler;


#[actix_web::main]
async fn main() -> std::io::Result<()> {
    HttpServer::new(|| {
        let cors = Cors::default()
            //.allow_any_origin()
            .allowed_origin("http://localhost:5173")
            .allowed_methods(vec!["GET", "POST", "OPTIONS"])
            .allowed_headers(vec!["Content-Type"]);

        App::new()
            .wrap(Cors::permissive()) 
            .wrap(cors) // 🔥 Enable CORS
            //.service(fs::Files::new("/", "../dist").index_file("index.html"))
            .service(create_session)
            .service(websocket_handler)
    })
    .bind(("127.0.0.1", 6969))?
    .run()
    .await
}