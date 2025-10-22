use std::vec;   
use actix_web::{web, App, HttpServer};
use actix_cors::Cors;
use actix::Actor;
use dotenv::dotenv;
use sqlx::postgres::PgPoolOptions;
use std::sync::Mutex;
use std::collections::HashMap;
use openssl::ssl::{SslAcceptor, SslFiletype, SslMethod};

mod components;

use crate::components::api::ai_chat::handle_chat;
use crate::components::structs::auth::ChallengeStore;
use crate::components::websockets::video_conference::{ws_index, WebSocketManager};

use crate::components::authentication::auth::{get_challenge, logout_user, register_user, verify_id, verify_login, verify_lawyer_login, verify_token, sign_lawyer, verify_attribute};

use crate::components::database::database_query::{leave_room, join_room, get_rooms, get_users_table, get_lawyer_available_slots, get_lawyers, get_lawyer_calendar, get_all_lawyer_slots, get_lawyer_unavailable_slots};
use crate::components::authentication::database_admin::{get_user_room, get_user_info, get_data};

//use crate::components::userchat::{ws_chat, ChatManager};

#[actix_web::main]
async fn main() -> std::io::Result<()> {
    dotenv().ok();
    let server = WebSocketManager::new().start();
    let db_url = std::env::var("DATABASE_URL").expect("DATABASE_URL not set");
    let store = web::Data::new(ChallengeStore{
        challenges: Mutex::new(HashMap::new()),
    });
    //let chat_server = ChatManager::new().start();

    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(&db_url)
        .await
        .expect("DB connection failed");

    // 🔥 Setup HTTPS with mkcert
    let mut builder = SslAcceptor::mozilla_intermediate(SslMethod::tls()).unwrap();
    builder
        .set_private_key_file("~/Desktop/webrtc-test-branch/MIL-Online/webrtc/localhost+2-key.pem", SslFiletype::PEM)
        .unwrap();
    builder
        .set_certificate_chain_file("~/Desktop/webrtc-test-branch/MIL-Online/webrtc/localhost+2.pem")
        .unwrap();

    // println!("Serving HTTPS at https://192.168.1.100:6969");

    HttpServer::new(move || {
        let cors = Cors::default()
            .allow_any_origin()
            // .allowed_origin("http://127.0.0.1:5173")
            // .allowed_origin("http://localhost:5173")
            .allowed_methods(vec!["GET", "POST"])
            .allowed_headers(vec!["Content-Type"])
            .supports_credentials();

        App::new()
            .wrap(cors) // 🔥 Enable CORS
            .app_data(store.clone())
            .app_data(web::Data::new(server.clone()))
            .app_data(web::Data::new(pool.clone()))
            
            

            //WebSockets
            .route("/ws/{room_id}", web::get().to(ws_index)) // VideoConference

            //Authentication
            .route("/api/signup", web::post().to(register_user))
            
            .route("/api/login/verify", web::post().to(verify_login))
            .route("/api/login/verify_lawyer", web::post().to(verify_lawyer_login))
            .route("/api/login/challenge", web::get().to(get_challenge))

            .route("api/logout", web::post().to(logout_user))
            .route("/api/idp_verify", web::post().to(verify_id))
            .route("/api/verify", web::get().to(verify_token))

            // Nostr custom event verification
            .route("/sign_lawyer", web::post().to(sign_lawyer))
            .route("/verify_attribute", web::post().to(verify_attribute))


            //Database
            .route("/bookings/{lawyer_id}", web::get().to(get_lawyer_available_slots))
            .route("/lawyer_unavailable_slots/{lawyer_id}", web::get().to(get_lawyer_unavailable_slots))
            .route("/lawyer_all_slots", web::get().to(get_all_lawyer_slots))
            .route("/lawyers", web::get().to(get_lawyers))
            .route("/db_api/users", web::get().to(get_users_table))
            .route("/db_api/user", web::get().to(get_user_info))
            .route("db_api/rooms", web::get().to(get_rooms))
            .route("db_api/join_room/{room_id}", web::post().to(join_room))
            .route("/db_api/leave_room/{room_id}", web::post().to(leave_room))
            .route("/db_api/user_room", web::get().to(get_user_room))
            .route("/db_api/data", web::get().to(get_data))
            // .route("/get_lawyer_calendar", web::get().to(get_lawyer_calendar))
            
            //.app_data(web::Data::new(chat_server.clone()))
            .route("/ai_chat", web::post().to(handle_chat)) // Chat API
            //.route("/chat", web::get().to(ws_chat)) // WebSocket route
            
    })
    .bind_openssl(("0.0.0.0", 6969), builder)?
    .run()
    .await
}