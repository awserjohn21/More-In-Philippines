use actix_web::{web, HttpResponse, Responder, HttpRequest};
use jsonwebtoken::{decode, DecodingKey, Validation};


use crate::components::structs::auth::UserInfo;
use crate::components::structs::database::{RoomInfo, DataInfo}; 

pub async fn get_data(
    pool: web::Data<sqlx::PgPool>
) -> impl Responder {
    let result = sqlx::query_as!(
        DataInfo,
        "Select id, ticket_number, docs, image, created_at::date as created_at from tickets"
    ).
    fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(tickets) => HttpResponse::Ok().json(tickets),
        Err(e) => {
            eprintln!("Database query failed: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}

// User Queries
pub async fn get_users_table(
    pool: web::Data<sqlx::PgPool>,
) -> impl Responder {
    let result = sqlx::query_as!(
        UserInfo,
        "SELECT id, name, email FROM users"
    )
    .fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(users) => HttpResponse::Ok().json(users),
        Err(e) => {
            eprintln!("Database query failed: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}


// Room Queries
pub async fn create_room_for_user(
    pool: &sqlx::PgPool,
    user_id: i32,
    user_name: &str,
) -> Result<(), sqlx::Error> {
    // let room_name = format!("{}'s Room", user_name);
    sqlx::query!(
        "INSERT INTO rooms (room_id, room_name, user_count, active) VALUES ($1, $2, $3, $4)",
        user_id,
        user_name,
        0,
        false
    )
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn get_rooms(
    pool: web::Data<sqlx::PgPool>,
) -> impl Responder {
    let result = sqlx::query_as!(
        RoomInfo,
        "SELECT room_id, room_name, user_count, active FROM rooms"
    )
    .fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(users) => HttpResponse::Ok().json(users),
        Err(e) => {
            eprintln!("Database query failed: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}

pub async fn join_room(
    pool: web::Data<sqlx::PgPool>,
    room_id: web::Path<i32>,
) -> impl Responder {
    println!("Joining Room {}", room_id);

    // Check current user_count
    let room = sqlx::query!(
        "SELECT user_count FROM rooms WHERE room_id = $1",
        *room_id
    )
    .fetch_one(pool.get_ref())
    .await;

    if let Ok(r) = room {
        if r.user_count >= 5 {
            return HttpResponse::BadRequest().body("Room is full");
        }
    } else {
        return HttpResponse::InternalServerError().body("Failed to fetch room info");
    }


    let result = sqlx::query!(
        "UPDATE rooms SET user_count = user_count + 1, active = true WHERE room_id = $1",
        *room_id
    )
    .execute(pool.get_ref())
    .await;

    match result {
        Ok(_) => HttpResponse::Ok().body("Joined room successfully"),
        Err(e) => {
            eprintln!("Failed to join room: {:?}", e);
            HttpResponse::InternalServerError().body("Could not join room")
        }
    }
}

pub async fn leave_room(
    pool: web::Data<sqlx::PgPool>,
    room_id: web::Path<i32>,
) -> impl Responder {
    println!("Leaving Room {}", room_id);

    // Fetch current user count
    let room = sqlx::query!(
        "SELECT user_count FROM rooms WHERE room_id = $1",
        *room_id
    )
    .fetch_one(pool.get_ref())
    .await;

    let user_count = match room {
        Ok(r) => r.user_count,
        Err(e) => {
            eprintln!("Failed to fetch room info: {:?}", e);
            return HttpResponse::InternalServerError().body("Room not found");
        }
    };

    // Prevent negative user count
    if user_count <= 0 {
        return HttpResponse::BadRequest().body("No users in the room");
    }

    // Decrement user_count and deactivate room if it reaches 0
    let result = if user_count == 1 {
        sqlx::query!(
            "UPDATE rooms SET user_count = user_count - 1, active = false WHERE room_id = $1",
            *room_id
        )
        .execute(pool.get_ref())
        .await
    } else {
        sqlx::query!(
            "UPDATE rooms SET user_count = user_count - 1 WHERE room_id = $1",
            *room_id
        )
        .execute(pool.get_ref())
        .await
    };

    match result {
        Ok(_) => HttpResponse::Ok().body("Left room successfully"),
        Err(e) => {
            eprintln!("Failed to leave room: {:?}", e);
            HttpResponse::InternalServerError().body("Could not leave room")
        }
    }
}

