
use actix_web::{web, HttpResponse, Responder, HttpRequest};

use jsonwebtoken::{encode, EncodingKey, Header, decode, DecodingKey, Validation};
use chrono;
use dotenv::dotenv;

use std::{env, str::FromStr};
use actix_web::cookie::{Cookie, SameSite, time::{OffsetDateTime, Duration}};
use bardecoder::{default_decoder};
use reqwest::{dns::Resolve, Client};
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

// =================Signup==================
pub async fn register_user(
    pool: web::Data<sqlx::PgPool>,
    form: web::Json<SignupRequest>,
) -> impl Responder {
    let user_result = sqlx::query!(
        "INSERT INTO users (npub, is_lawyer) VALUES ($1, $2) RETURNING id, npub, is_lawyer",
        form.npub,
        form.is_lawyer
    )
    .fetch_one(pool.get_ref())
    .await;

    match user_result {
        Ok(user) => {
            if user.is_lawyer {
                if let Err(e) = create_room_for_user(pool.get_ref(), user.id, &user.npub).await {
                    eprintln!("Room creation failed: {:?}", e);
                    return HttpResponse::InternalServerError()
                        .body("User created, but failed to create room.");
                }
            }

            HttpResponse::Ok().json(serde_json::json!({
                "message": if user.is_lawyer {
                    "Lawyer registered and room created successfully."
                } else {
                    "User registered successfully (no room created)."
                },
                "user_id": user.id,
                "user_name": user.npub,
                "is_lawyer": user.is_lawyer
            }))
        }
        Err(e) => {
            eprintln!("User registration failed: {:?}", e);
            HttpResponse::InternalServerError().body("Failed to register user.")
        }
    }
}

// ====================JWT TOKEN===================
pub fn create_jwt(npub: String, user_id: i32, role: String) -> Result<String, jsonwebtoken::errors::Error> {
    dotenv().ok();
    let jwt_secret_key = env::var("JWT_SECRET").expect("JWT_SECRET not set");
    println!("Using JWT_SECRET: {}", jwt_secret_key);

    let expiration = chrono::Utc::now()
        .checked_add_signed(chrono::Duration::hours(1))
        .unwrap()
        .timestamp() as usize;



    let claims: Claims = match role.as_str() {
        "client" => Claims {
            sub: npub,
            user_id: user_id,
            role: "client".to_string(),
            exp: expiration,
        },
        "lawyer" => Claims {
            sub: npub,
            user_id: user_id,
            role: "lawyer".to_string(),
            exp: expiration,
        },
        _ => Claims {
            sub: npub,
            user_id: user_id,
            role: "guest".to_string(),
            exp: expiration,
        },
    };



    match encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(jwt_secret_key.as_bytes()),
    ) {
        Ok(token) => {
            println!("JWT token created successfully");
            Ok(token)
        }
        Err(e) => {
            eprintln!("JWT creation error: {:?}", e);
            Err(e)
        }
    }
}



// ===============Login v1.2=====================

pub async fn get_challenge(
    store: web::Data<ChallengeStore>,
    query: web::Query<ChallengeQuery>
) -> impl Responder {
    let challenge: String = rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(32)
        .map(char::from)
        .collect();

    store
        .challenges
        .lock()
        .unwrap()
        .insert(query.npub.clone(), challenge.clone());

    println!("Challenge created for npub {}: {}", query.npub, challenge);
    println!("Current challenges: {:?}", store.challenges.lock().unwrap().keys());

    HttpResponse::Ok().json(serde_json::json!({"challenge": challenge}))
}


pub fn verify_signature(event: &NostrEventPayload, sig_hex: &str) -> bool {
    use secp256k1::{Secp256k1, XOnlyPublicKey, Message, schnorr::Signature as SchnorrSignature};
    use sha2::{Sha256, Digest};

    println!("\n--- Verifying Nostr Signature ---");

    // Step 1: Serialize the event per NIP-01
    let serialized = serde_json::json!([
        0,
        event.pubkey,
        event.created_at,
        event.kind,
        event.tags,
        event.content
    ])
    .to_string();

    println!("Serialized event: {}", serialized);

    let hash = Sha256::digest(serialized.as_bytes());
    let hash_hex = hex::encode(&hash);

    println!("SHA256 hash: {}", hash_hex);

    let message = match Message::from_slice(&hash) {
        Ok(m) => m,
        Err(e) => {
            println!("❌ Failed to parse message from hash: {:?}", e);
            return false;
        }
    };

    // Step 2: Decode hex pubkey (not npub)
    let pubkey = match nostr::PublicKey::from_str(&event.pubkey) {
        Ok(pk) => pk,
        Err(e) => {
            println!("❌ Invalid bech32 pubkey (npub): {:?}, error: {:?}", event.pubkey, e);
            return false;
        }
    };

    // Step 3: Decode signature
    let sig_bytes = match hex::decode(sig_hex) {
        Ok(b) => b,
        Err(e) => {
            println!("❌ Failed to decode signature hex: {:?}, error: {:?}", sig_hex, e);
            return false;
        }
    };

    let signature = match SchnorrSignature::from_slice(&sig_bytes) {
        Ok(sig) => sig,
        Err(e) => {
            println!("❌ Failed to parse Schnorr signature: {:?}", e);
            return false;
        }
    };

    // Step 4: Decode pubkey as XOnlyPublicKey
    let xonly_pubkey = match XOnlyPublicKey::from_slice(&pubkey.to_bytes()) {
        Ok(pk) => pk,
        Err(e) => {
            println!("❌ Failed to convert pubkey to XOnly: {:?}", e);
            return false;
        }
    };

    // Step 5: Verify the signature
    let secp = Secp256k1::verification_only();
    let result = secp.verify_schnorr(&signature, &message, &xonly_pubkey);

    match result {
        Ok(_) => {
            println!("✅ Signature verified successfully!");
            true
        }
        Err(e) => {
            println!("❌ Signature verification failed: {:?}", e);
            false
        }
    }
}

pub async fn logout_user(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
) -> impl Responder {
    // Use check_auth to extract user claims
    let claims = match check_auth(&req) {
        Ok(claims) => claims,
        Err(resp) => return resp, // Unauthorized if token is missing/invalid
    };

    // Use claims.sub (user_id) to deactivate the room
    let result = sqlx::query!(
        "UPDATE rooms SET active = FALSE WHERE room_id = $1",
        claims.user_id
    )
    .execute(pool.get_ref())
    .await;

    if let Err(e) = result {
        eprintln!("DB error while setting active to false: {:?}", e);
        return HttpResponse::InternalServerError()
            .body("Failed to update user status.");
    }

    let end_cookie = Cookie::build("auth_token", "")
        .path("/")
        .http_only(true)
        .secure(false)
        .max_age(Duration::seconds(0))
        .finish();

    HttpResponse::Ok()
        .cookie(end_cookie)
        .json(serde_json::json!({ "message": "Logout successful" }))
}


// ==============Check/Verify JWT Cookies==============
pub fn check_auth(req: &HttpRequest) -> Result<Claims, actix_web::HttpResponse> {
    let cookie = match req.cookie("auth_token") {
        Some(c) => c,
        None => return Err(actix_web::HttpResponse::Unauthorized().body("No auth token")),
    };

    let secret = std::env::var("JWT_SECRET").unwrap_or_else(|_| "secret".into());

    let claims = match decode::<Claims>(
        cookie.value(),
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::default(),
    ) {
        Ok(token) => token.claims,
        Err(_) => return Err(actix_web::HttpResponse::Unauthorized().body("Invalid token")),
    };

    Ok(claims)
}

pub async fn verify_token(req: HttpRequest) -> impl Responder {
    let claims = match check_auth(&req) {
        Ok(claims) => claims,
        Err(resp) => return resp, // Early return with error response
    };

    HttpResponse::Ok().json(serde_json::json!({
        "message": "Authorized access",
        "user_id": claims.sub,
        "role": claims.role
    }))
}

