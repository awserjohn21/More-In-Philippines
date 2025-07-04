use actix_web::{web, HttpResponse, Responder, HttpRequest};
use jsonwebtoken::{decode, DecodingKey, Validation};


use crate::components::structs::auth::UserInfo; 
use crate::components::structs::auth::{Claims}; 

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

// Get User Info Authentication
pub async fn get_user_info(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> impl Responder {
    let cookie = match req.cookie("auth_token") {
        Some(c) => c,
        None => return HttpResponse::Unauthorized().body("No auth token"),
    };

    let secret = std::env::var("JWT_SECRET").unwrap_or_else(|_| "secret".into());

    let claims = match decode::<Claims>(
        cookie.value(),
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::default(),
    ) {
        Ok(token) => token.claims,
        Err(_) => return HttpResponse::Unauthorized().body("Invalid token"),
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
