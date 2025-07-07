use actix_web::{web, HttpResponse, Responder, HttpRequest};
use jsonwebtoken::{decode, DecodingKey, Validation};

use crate::components::structs::auth::UserInfo; 
use crate::components::structs::database::RoomInfo;
use crate::components::structs::auth::{Claims}; 
use crate::components::authentication::auth::check_auth;



// Get User Info Authentication
pub async fn get_user_info(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> impl Responder {
    let claims = match check_auth(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    let result = sqlx::query_as!(
        UserInfo,
        "SELECT id, name, email FROM users WHERE id = $1",
        claims.sub
    )
    .fetch_one(pool.get_ref())
    .await;

    match result {
        Ok(user) => HttpResponse::Ok().json(serde_json::json!({ "name": user.name })),
        Err(_) => HttpResponse::InternalServerError().body("User not found"),
    }
}


// Get User Room
pub async fn get_user_room(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> impl Responder {
    let claims = match check_auth(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    let result = sqlx::query_as!(
        RoomInfo,
        "SELECT room_id, room_name, user_count, active FROM rooms WHERE room_id = $1",
        claims.sub
    )
    .fetch_one(pool.get_ref())
    .await;

    match result {
        Ok(room) => HttpResponse::Ok().json(room),
        Err(_) => HttpResponse::InternalServerError().body("Room not found"),
    }
}
