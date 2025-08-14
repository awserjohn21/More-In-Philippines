use std::vec;   
use actix_web::{web, App, HttpServer};
use actix_cors::Cors;
use actix::Actor;
use dotenv::dotenv;
use sqlx::postgres::PgPoolOptions;

mod components;

use crate::components::api::ai_chat::handle_chat;
use crate::components::websockets::video_conference::{ws_index, WebSocketManager};
use crate::components::authentication::auth::{logout_user, login_user, register_user, verify_id, verify_token};
use crate::components::database::database_query::{leave_room, join_room, get_rooms, get_users_table};
use crate::components::authentication::database_admin::{get_user_room, get_user_info, get_data};
//use crate::components::userchat::{ws_chat, ChatManager};

#[actix_web::main]
async fn main() -> std::io::Result<()> {
    dotenv().ok();
    let server = WebSocketManager::new().start();
    let db_url = std::env::var("DATABASE_URL").expect("DATABASE_URL not set");
    //let chat_server = ChatManager::new().start();

    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(&db_url)
        .await
        .expect("DB connection failed");

    HttpServer::new(move || {
        let cors = Cors::default()
            .allow_any_origin()
            // .allowed_origin("http://127.0.0.1:5173")
            .allowed_methods(vec!["GET", "POST"])
            .allowed_headers(vec!["Content-Type"])
            .supports_credentials();

        App::new()
            .wrap(cors) // 🔥 Enable CORS
            .app_data(web::Data::new(server.clone()))
            .app_data(web::Data::new(pool.clone()))

            //WebSockets
            .route("/ws/{room_id}", web::get().to(ws_index)) // VideoConference

            //Authentication
            .route("/api/signup", web::post().to(register_user))
            .route("/api/login", web::post().to(login_user))
            .route("api/logout", web::post().to(logout_user))
            .route("/api/idp_verify", web::post().to(verify_id))
            .route("/api/verify", web::get().to(verify_token))

            //Database
            .route("/db_api/users", web::get().to(get_users_table))
            .route("/db_api/user", web::get().to(get_user_info))
            .route("db_api/rooms", web::get().to(get_rooms))
            .route("db_api/join_room/{room_id}", web::post().to(join_room))
            .route("/db_api/leave_room/{room_id}", web::post().to(leave_room))
            .route("/db_api/user_room", web::get().to(get_user_room))
            .route("/db_api/data", web::get().to(get_data))
            
            
            //.app_data(web::Data::new(chat_server.clone()))
            .route("/ai_chat", web::post().to(handle_chat)) // Chat API
            //.route("/chat", web::get().to(ws_chat)) // WebSocket route
            
    })
    .bind(("127.0.0.1", 6969))?
    .run()
    .await
}