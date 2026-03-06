use actix_web::{web, HttpResponse, Responder};
use actix_web::cookie::{Cookie, SameSite, time::{OffsetDateTime, Duration}};
use aws_config::default_provider::token;
use chrono::{DateTime, Utc, Duration as ChronoDuration};


use crate::components::enums::auth::TokenType;
use crate::components::structs::auth::{
    VerifyLoginRequest,
    ChallengeStore, 
    UserInfo
}; 
use crate::components::authentication::global_auth::{verify_signature, create_jwt, extract_jti};

/// Verifies a client login request.
/// 
/// Validates the challenge and Nostr signature, upserts the user in the database,
/// activates their room, and issues access/refresh tokens.
pub async fn verify_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> impl Responder {
    println!("Verifying challenge for npub: {}", form.npub);
    println!(
        "Current challenges before removal: {:?}",
        store.challenges.lock().unwrap().keys()
    );

    let mut challenges = store.challenges.lock().unwrap();
    let challenge = match challenges.remove(&form.npub) {
        Some(ch) => ch,
        None => return HttpResponse::Unauthorized().body("No challenge found or expired"),
    };

    if form.event.content != challenge {
        return HttpResponse::Unauthorized().body("Challenge mismatch");
    }

    if !verify_signature(&form.event, &form.signature) {
        return HttpResponse::Unauthorized().body("Invalid signature");
    }

    // Try lookup user by npub
    let maybe_user = sqlx::query_as!(
        UserInfo,
        "SELECT id, npub, is_lawyer FROM users WHERE npub = $1",
        form.npub
    )
    .fetch_optional(pool.get_ref())
    .await;

    let user = match maybe_user {
        Ok(Some(user)) => {
            println!("User found: id = {}, npub = {:?}", user.id, user.npub);
            user
        }
        Ok(None) => {
            println!("User not found, inserting new user: {}", form.npub);
            match sqlx::query_as!(
                UserInfo,
                "INSERT INTO users (npub, is_lawyer) VALUES ($1, false) RETURNING id, npub, is_lawyer",
                form.npub
            )
            .fetch_one(pool.get_ref())
            .await
            {
                Ok(new_user) => new_user,
                Err(e) => {
                    eprintln!("Failed to insert new user: {:?}", e);
                    return HttpResponse::InternalServerError().body("Failed to create user");
                }
            }
        }
        Err(e) => {
            eprintln!("DB error: {:?}", e);
            return HttpResponse::InternalServerError().body("DB error");
        }
    };

    // Update rooms.active if needed
    let _ = sqlx::query!("UPDATE rooms SET active = TRUE WHERE room_id = $1", user.id)
        .execute(pool.get_ref())
        .await;

    let access_token = match create_jwt (user.npub.clone(), user.id, "client".to_string(), TokenType::Access) {
        Ok(token) => token,
        Err(_) => return HttpResponse::InternalServerError().body("Failed to create access token"),
    };

    let refresh_token = match create_jwt(user.npub.clone(), user.id, "client".to_string(), TokenType::Refresh) {
        Ok(token) => token,
        Err(_) => return HttpResponse::InternalServerError().body("Failed to create refresh token"),
    };

    let jti = match extract_jti(&refresh_token).await {
        Some(jti) => jti,
        None => {
            eprintln!("Failed to extract JTI from refresh token");
            return HttpResponse::InternalServerError().body("Failed to extract JTI from refresh token");
        }
    };

    let access_cookie = Cookie::build("access_token", access_token)
        .path("/")
        .http_only(true)
        .same_site(SameSite::None)
        .secure(true) // set to true in prod
        .expires(OffsetDateTime::now_utc() + Duration::hours(1))
        .finish();

    let refresh_cookie = Cookie::build("refresh_token", refresh_token)
        .path("/")
        .http_only(true)
        .same_site(SameSite::None)
        .secure(true) // set to true in prod
        .expires(OffsetDateTime::now_utc() + Duration::hours(24 * 30))
        .finish();

    let expiration = Utc::now() + ChronoDuration::days(30);
    let created_at = Utc::now();

    match sqlx::query!(
        "
        INSERT INTO refresh_tokens (user_id, token_hash, created_at, expires_at) 
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (user_id) 
        DO UPDATE SET 
            token_hash = EXCLUDED.token_hash, 
            created_at = EXCLUDED.created_at, 
            expires_at = EXCLUDED.expires_at
        ",
        user.id as i64,
        jti,
        created_at,
        expiration
    )
    .execute(pool.get_ref())
    .await
    {
        Ok(_) => {
            println!("Access token stored successfully for user_id: {}", user.id);
        },
        Err(e) => {
            eprintln!("Failed to insert refresh token: {}", e);
            return HttpResponse::InternalServerError().body("Failed to insert refresh token");
        }
    };


    HttpResponse::Ok()
        .cookie(refresh_cookie)
        .json(serde_json::json!({
            "message": "Login Successful",
            "npub": "user.npub"
        }))
}