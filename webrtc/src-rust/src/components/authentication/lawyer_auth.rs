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
    UserInfo,
    PromotionRequest
}; 
use crate::components::database::database_query::create_room_for_user;
use crate::components::authentication::global_auth::{verify_signature, create_jwt};

pub async fn verify_lawyer_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> impl Responder {
    println!("Verifying (lawyer) challenge for npub: {}", form.npub);

    let mut challenges = store.challenges.lock().unwrap();
    let challenge = match challenges.remove(&form.npub) {
        Some(ch) => ch,
        None => return HttpResponse::Unauthorized().json(serde_json::json!({
            "status": "error",
            "message": "No challenge found or expired"
        })),
    };

    if form.event.content != challenge {
        return HttpResponse::Unauthorized().json(serde_json::json!({
            "status": "error",
            "message": "Challenge mismatch"
        }));
    }

    if !verify_signature(&form.event, &form.signature) {
        return HttpResponse::Unauthorized().json(serde_json::json!({
            "status": "error",
            "message": "Invalid signature"
        }));
    }

    // 🔍 Lookup user
    let maybe_user = sqlx::query_as!(
        UserInfo,
        "SELECT id, npub, is_lawyer FROM users WHERE npub = $1",
        form.npub
    )
    .fetch_optional(pool.get_ref())
    .await;

    let user = match maybe_user {
        Ok(Some(user)) => {
            println!(
                "User found: id = {}, npub = {}, is_lawyer = {}",
                user.id, user.npub, user.is_lawyer
            );
            user
        }
        Ok(None) => {
            println!("Lawyer not found, inserting new user with is_lawyer=false: {}", form.npub);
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
                    eprintln!("Failed to insert new lawyer: {:?}", e);
                    return HttpResponse::InternalServerError().json(serde_json::json!({
                        "status": "error",
                        "message": "Failed to create user"
                    }));
                }
            }
        }
        Err(e) => {
            eprintln!("DB error: {:?}", e);
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "status": "error",
                "message": "DB error"
            }));
        }
    };

    // 🚨 Check lawyer status
    if !user.is_lawyer {
        return HttpResponse::Ok().json(serde_json::json!({
            "status": "needs_verification",
            "message": "Lawyer verification required",
            "redirect_to": "/admin/verification",
            "npub": user.npub
        }));
    }

    // ✅ Normal lawyer login
    let _ = sqlx::query!("UPDATE rooms SET active = TRUE WHERE room_id = $1", user.id)
        .execute(pool.get_ref())
        .await;

    match create_jwt(user.npub.clone(), user.id, "lawyer".to_string()) {
        Ok(token) => {
            let cookie = Cookie::build("auth_token", token)
                .path("/")
                .http_only(true)
                .same_site(SameSite::Lax)
                .secure(false) // set to true in prod
                .expires(OffsetDateTime::now_utc() + Duration::hours(1))
                .finish();

            HttpResponse::Ok().cookie(cookie).json(serde_json::json!({
                "status": "ok",
                "message": "Lawyer login successful",
                "npub": user.npub
            }))
        }
        Err(_) => HttpResponse::InternalServerError().json(serde_json::json!({
            "status": "error",
            "message": "Failed to generate token"
        })),
    }
}

pub async fn promote_user(
    pool: web::Data<sqlx::PgPool>,
    form: web::Json<PromotionRequest>,
) -> impl Responder {
    // 🔍 Lookup user
    println!("Promoting user: {}", form.npub);
    let maybe_user = sqlx::query_as!(
        UserInfo,
        "SELECT id, npub, is_lawyer FROM users WHERE npub = $1",
        form.npub
    )
    .fetch_optional(pool.get_ref())
    .await;

    let user = match maybe_user {
        Ok(Some(user)) => {
            println!(
                "User found: id = {}, npub = {}, is_lawyer = {}",
                user.id, user.npub, user.is_lawyer
            );
            user
        }
        Ok(None) => {
            return HttpResponse::NotFound().json(serde_json::json!({
                "status": "error",
                "message": "User not found"
            }));
        }
        Err(e) => {
            eprintln!("DB error: {:?}", e);
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "status": "error",
                "message": "DB error"
            }));
        }
    };

    // 🚨 Check lawyer status
    if user.is_lawyer {
        return HttpResponse::Ok().json(serde_json::json!({
            "status": "error",
            "message": "User is already a lawyer"
        }));
    }

    // ✅ Promote user to lawyer
    match sqlx::query!("UPDATE users SET is_lawyer = TRUE WHERE npub = $1", user.npub)
        .execute(pool.get_ref())
        .await
    {
        Ok(_) => {
            // ✅ Call create_user_room here
            if let Err(e) = create_room_for_user(pool.get_ref(), user.id, &user.npub).await {
                eprintln!("Error creating user room: {:?}", e);
                // You can choose whether this should fail the whole response or not.
                // Here we log the error but still return success.
            }

            HttpResponse::Ok().json(serde_json::json!({
                "status": "ok",
                "message": "User promoted to lawyer"
            }))
        }
        Err(e) => {
            eprintln!("DB error: {:?}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "status": "error",
                "message": "DB error"
            }))
        }
    }
}

// ===============QR ID Verfication===============
fn decode_qr(base64_str: &str) -> Result<String, Box<dyn std::error::Error>> {
    println!("Striping base64 prefix...");

    let base64_data = base64_str
        .strip_prefix("data:image/jpeg;base64,")
        .unwrap_or(base64_str);

    println!("Decoding QR code: {}", base64_data);

    let decoded_data = general_purpose::STANDARD.decode(base64_data).unwrap();
    let img = ::image::load_from_memory(&decoded_data)?.to_rgba8();

    let decoder = default_decoder();
    let results = decoder.decode(&img);

    for result in results {
        match result {
            Ok(text) => {
                if text.starts_with("https://admin.myibp.ph/verify/user?id=") {
                    return Ok(text);
                } else {
                    eprintln!("Invalid QR code URL: {}", text);
                }
            }
            Err(e) => eprintln!("Failed to decode: {}", e),
        }
    }

    Err("No valid QR code found".into())
}

fn generate_5_digits() -> u64 {
    let mut rng = rand::thread_rng();
    rng.gen_range(10000..99999)
}

async fn request_api() -> Result<String, Box<dyn std::error::Error>> {
    println!("Requesting API...");

    let id = generate_5_digits();

    let client = Client::new();

    let payload = Payload {
        user_id: id,
        uri: "access".to_string(),
        action: "generate-token".to_string(),
    };

    let api_url = "https://www.myibp.ph/rest-api";

    let response = client
        .post(api_url)
        .form(&payload)  // <-- just switch from .json() to .form()
        .send()
        .await?;

    if response.status().is_success() {
        let body = response.text().await?;

        let outer: OuterResponse = serde_json::from_str(&body)?;
        let inner: InnerData = serde_json::from_str(&outer.data)?;

        Ok(inner.access_token)
    } else {
        Err(format!("Request failed with status: {}", response.status()).into())
    }

}

pub async fn verify_id(req: web::Json<Base64Request>) -> impl Responder {
    println!("Verifying ID...");

    let base_url = match decode_qr(&req.data) {
        Ok(url) => url,
        Err(e) => return HttpResponse::BadRequest().body(format!("QR decode error: {}", e)),
    };

    let key = match request_api().await {
        Ok(k) => k,
        Err(e) => return HttpResponse::InternalServerError().body(format!("API key error: {}", e)),
    };

    let client = Client::new();
    let response = match client.get(base_url).query(&[("key", key)]).send().await {
        Ok(res) => res,
        Err(e) => return HttpResponse::BadGateway().body(format!("Request error: {}", e)),
    };

    match response.status().as_u16() {
        200 => HttpResponse::Ok().json(VerificationResponse { valid: true }),
        404 => HttpResponse::Ok().json(VerificationResponse { valid: false }),
        other => HttpResponse::InternalServerError()
            .body(format!("Unexpected status code: {}", other)),
    }
}

