use actix_web::{web, HttpResponse, Responder, HttpRequest};

use jsonwebtoken::{encode, EncodingKey, Header, decode, DecodingKey, Validation};
use chrono;
use dotenv::dotenv;

use std::{env, str::FromStr};
use actix_web::cookie::{Cookie, SameSite, time::{OffsetDateTime, Duration}};
use bardecoder::{default_decoder};
use reqwest::Client;
use rand::{distributions::Alphanumeric, Rng};
use base64::{engine::general_purpose, Engine as _};

use nostr::prelude::*;


use crate::components::structs::auth::{
    Base64Request, 
    VerifyLoginRequest,
    ChallengeStore, 
    ChallengeQuery,
    Claims, 
    InnerData, 
    // LoginRequest, 
    OuterResponse, 
    Payload, 
    NostrEventPayload,
    SignupRequest, 
    VerificationResponse,
    UserInfo
}; 
use crate::components::database::database_query::create_room_for_user;
use crate::components::authentication::global_auth::{verify_signature, create_jwt};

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

    match create_jwt(user.npub.clone(), user.id, "client".to_string()) {
        Ok(token) => {
            let cookie = Cookie::build("auth_token", token)
                .path("/")
                .http_only(true)
                .same_site(SameSite::Lax)
                .secure(false) // set to true in prod
                .expires(OffsetDateTime::now_utc() + Duration::hours(1))
                .finish();

            HttpResponse::Ok().cookie(cookie).json(serde_json::json!({
                "message": "Login successful",
                "npub": user.npub
            }))
        }
        Err(_) => HttpResponse::InternalServerError().body("Failed to generate token"),
    }
}