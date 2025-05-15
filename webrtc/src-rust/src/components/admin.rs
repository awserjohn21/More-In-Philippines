// use actix::fut::future::result;
use actix_web::{web, HttpResponse, Responder};
use bcrypt::{hash, verify};
use jsonwebtoken::{encode, EncodingKey, Header};
// use uuid::Uuid;
use chrono;
use dotenv::dotenv;
use std::env;
use actix_web::cookie::{Cookie, SameSite, time::{OffsetDateTime, Duration}};

use crate::structs::admin::{Claims, LoginRequest, SignupRequest, UserInfo}; 

pub async fn register_user(
    pool: web::Data<sqlx::PgPool>,
    form: web::Json<SignupRequest>,
) -> impl Responder {
    let hashed = hash(&form.password, 10).unwrap();
    // let user_id = Uuid::new_v4();

    let res = sqlx::query!(
        "INSERT INTO users (name, email, password) VALUES ($1, $2, $3)",
        form.name,
        form.email,
        hashed
    )
    .execute(pool.get_ref())
    .await;

    match res {
        Ok(_) => HttpResponse::Ok().body("User registered successfully."),
        Err(e) => {
            eprintln!("DB error: {:?}", e);
            HttpResponse::InternalServerError().body("Failed to register user.")
        }
    }
}

fn create_jwt(user_id: &str) -> Result<String, jsonwebtoken::errors::Error> {
    dotenv().ok();
    let jwt_secret_key = env::var("JWT_SECRET").expect("JWT_SECRET not set");

    let expiration = chrono::Utc::now()
        .checked_add_signed(chrono::Duration::hours(1))
        .unwrap()
        .timestamp() as usize;

    let claims = Claims {
        sub: user_id.to_owned(),
        exp: expiration,
    };

    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(jwt_secret_key.as_bytes()),
    )
}

pub async fn login_user(
    pool: web::Data<sqlx::PgPool>,
    form: web::Json<LoginRequest>,
) -> impl Responder {
    println!("Login attempt: {}", form.email);
    let result = sqlx::query!(
        "SELECT id, email, password FROM users WHERE email = $1",
        form.email
    )
    .fetch_one(pool.get_ref())
    .await;

    println!("{:?}", result);
    match result {
        Ok(user) => {
            match verify(&form.password, &user.password) {
                Ok(true) => {
                    // Generate JWT
                    match create_jwt(&user.id.to_string()) {
                        Ok(token) => {
                            let cookie = Cookie::build("auth_token", token)
                                .path("/")
                                .http_only(true)
                                .same_site(SameSite::Lax)
                                .secure(false) // set to `true` in production (HTTPS)
                                .expires(OffsetDateTime::now_utc() + Duration::hours(1))
                                .finish();

                            HttpResponse::Ok()
                                .cookie(cookie)
                                .json(serde_json::json!({ "message": "Login successful" }))
                        },
                        Err(e) => {
                            eprintln!("JWT error: {:?}", e);
                            HttpResponse::InternalServerError().body("Failed to generate token.")
                        }
                    }
                }
                _ => HttpResponse::Unauthorized().body("Invalid credentials."),
            }
        }
        Err(sqlx::Error::RowNotFound) => {
            HttpResponse::Unauthorized().body("Invalid credentials.")
        }
        Err(e) => {
            eprintln!("Login DB error: {:?}", e);
            HttpResponse::InternalServerError().body("Server error.")
        }
    }
}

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