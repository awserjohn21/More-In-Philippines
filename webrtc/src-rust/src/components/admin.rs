use actix::fut::future::result;
use actix_web::{web, HttpResponse, Responder};
use bcrypt::bcrypt;
use jsonwebtoken::{encode, EncodingKey, Header};
use uuid::Uuid;
use chrono;

use crate::structs::admin::{RegisterInput, Claims}; 

pub async fn register_user(
    pool: web::Data<sqlx::PgPool>,
    form: web::Json<RegisterInput>,
) -> impl Responder {
    let hashed = bcrypt::hash(&form.password, 10).unwrap();
    let user_id = Uuid::new_v4();

    let res = sqlx::query!(
        "INSERT INTO users (email, password) VALUES ($1, $2)",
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
    let expiration = chrono::Utc::now()
        .checked_add_signed(chrono::Duration::days(7))
        .unwrap()
        .timestamp() as usize;

    let claims = Claims {
        sub: user_id.to_owned(),
        exp: expiration,
    };

    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(b"your-secret-key"),
    )
}

pub async fn login_user(
    pool: web::Data<sqlx::PgPool>,
    form: web::Json<RegisterInput>,
) -> impl Responder {

    let result = sqlx::query!(
        "SELECT * FROM users WHERE email = $1", 
        form.email
    )
        .fetch_one(pool.get_ref())
        .await;
    
    match result {
        Ok(result) => {
            match bcrypt::verify(&form.password, &result.password) {
                Ok(true) => HttpResponse::Ok().body("Login successful."),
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