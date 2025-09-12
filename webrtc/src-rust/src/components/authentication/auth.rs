
use actix_web::{error::InternalError, web, HttpRequest, HttpResponse, Responder};
use bcrypt::{hash, verify};
use jsonwebtoken::{encode, EncodingKey, Header, decode, DecodingKey, Validation};
use chrono;
use dotenv::dotenv;
use serde_json::json;
use std::env;
use actix_web::cookie::{Cookie, SameSite, time::{OffsetDateTime, Duration}};
use bardecoder::{default_decoder};
use reqwest::Client;
use rand::{distributions::Alphanumeric, Rng};
use base64::{engine::general_purpose, Engine as _};
use bech32::decode as bech32_decode;

use nostr::PublicKey;
use secp256k1::{PublicKey as SecpPublicKey};
use secp256k1::{Secp256k1, Message, Keypair, SecretKey as SecpSecretKey};
use secp256k1::ecdsa::Signature;
use secp256k1::hashes::{sha256, Hash};
use nostr::prelude::*;
use sha2::{Sha256, Digest};
use secp256k1::{
    XOnlyPublicKey, schnorr::Signature as SchnorrSignature, All
};
use std::str::FromStr;
use ::hex;


use crate::components::structs::auth::{
    Base64Request, ChallengeQuery, ChallengeStore, Claims, CustomMetadata, InnerData, LoginRequest, NostrEventPayload, OuterResponse, Payload, SignupRequest, VerificationResponse, VerifyLoginRequest
}; 
use crate::components::database::database_query::create_room_for_user;

// =================Signup==================
pub async fn register_user(
    pool: web::Data<sqlx::PgPool>,
    form: web::Json<SignupRequest>,
) -> impl Responder {
    let creds = &form.credentials;
    let hashed = hash(&creds.password, 10).unwrap();

    let user_result = sqlx::query!(
        "INSERT INTO users (name, email, password) VALUES ($1, $2, $3) RETURNING id, name",
        form.name,
        creds.email,
        hashed
    )
    .fetch_one(pool.get_ref())
    .await;

    match user_result {
        Ok(user) => {
            if let Err(e) = create_room_for_user(pool.get_ref(), user.id, &user.name).await {
                eprintln!("Room creation failed: {:?}", e);
                return HttpResponse::InternalServerError().body("User created, but failed to create room.");
            }

            HttpResponse::Ok().json(serde_json::json!({
                "message": "User and room registered successfully.",
                "user_id": user.id,
                "user_name": user.name
            }))
        }
        Err(e) => {
            eprintln!("User registration failed: {:?}", e);
            HttpResponse::InternalServerError().body("Failed to register user.")
        }
    }
}


// ====================JWT TOKEN===================
fn create_jwt(user_id: i32) -> Result<String, jsonwebtoken::errors::Error> {
    dotenv().ok();
    let jwt_secret_key = env::var("JWT_SECRET").expect("JWT_SECRET not set");
    println!("Using JWT_SECRET: {}", jwt_secret_key);

    let expiration = chrono::Utc::now()
        .checked_add_signed(chrono::Duration::hours(1))
        .unwrap()
        .timestamp() as usize;

    let claims = Claims {
        sub: user_id,
        role: "admin".to_string(),
        exp: expiration,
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


pub fn verify_signature(npub: &str, challenge: &String, sig_hex: &str) -> bool {
    println!("Verifying signature:");
    println!("npub: {}", npub);
    println!("challenge: {}", challenge);
    println!("sig_hex: {}", sig_hex);

    

    let pubkey = match nostr::PublicKey::from_bech32(npub) {
        Ok(pk) => pk,
        Err(_) => return false,
    };

    let sig_bytes = match hex::decode(sig_hex) {
        Ok(b) => b,
        Err(_) => return false,
    };

    let signature = match SchnorrSignature::from_slice(&sig_bytes) {
        Ok(sig) => sig,
        Err(_) => return false,
    };

    let challenge_hash = Sha256::digest(challenge.as_bytes());
    let message = match Message::from_slice(&challenge_hash) {
        Ok(m) => m,
        Err(_) => return false,
    };

    let xonly_pubkey = match XOnlyPublicKey::from_slice(&pubkey.to_bytes()) {
        Ok(pk) => pk,
        Err(_) => return false,
    };

    let secp = Secp256k1::verification_only();
    secp.verify_schnorr(&signature, &message, &xonly_pubkey).is_ok()
}



pub async fn verify_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> impl Responder {

    println!("Verifying challenge for npub: {}", form.npub);
    println!("Current challenges before removal: {:?}", store.challenges.lock().unwrap().keys());


    let mut challenges = store.challenges.lock().unwrap();
    let challenge = 
        match challenges.remove(&form.npub) {
            Some(ch) => ch,
            None => return HttpResponse::Unauthorized().body("No challenge found or expired"),
        };

    if !verify_signature(&form.npub, &challenge, &form.signature) {
        return HttpResponse::Unauthorized().body("Invalid signature");
    }

    // Lookup user by npub
    let user = sqlx::query!(
        "SELECT id, npub FROM users WHERE npub = $1",
        form.npub
    )
    .fetch_one(pool.get_ref())
    .await;

    match user {
        Ok(user) => {
            
            // Update rooms.active if needed
            let _ = sqlx::query!("UPDATE rooms SET active = TRUE WHERE room_id = $1", user.id)
                .execute(pool.get_ref())
                .await;
                println!("User found: id = {}, npub = {:?}", user.id, user.npub);
            match create_jwt(user.id) {
                Ok(token) => {
                    let cookie = Cookie::build("auth_token", token)
                        .path("/")
                        .http_only(true)
                        .same_site(SameSite::Lax)
                        .secure(false) // true in prod
                        .expires(OffsetDateTime::now_utc() + Duration::hours(1))
                        .finish();

                    HttpResponse::Ok()
                        .cookie(cookie)
                        .json(serde_json::json!({ "message": "Login successful" }))
                }
                Err(_) => HttpResponse::InternalServerError().body("Failed to generate token"),
            }
        }
        Err(sqlx::Error::RowNotFound) => HttpResponse::Unauthorized().body("User not found"),
        Err(_) => HttpResponse::InternalServerError().body("DB error"),
    }
}


//================Login v1.0=====================
// pub async fn login(
//     pool: web::Data<sqlx::PgPool>,
//     form: web::Json<LoginRequest>,
// ) -> impl Responder {
//     println!("Login attempt...");

    
//     let pubkey_bech32 = &form.nsec;

//     println!("Derived public key (npub): {}", pubkey_bech32);

//     // Query user by public key
//     let result = sqlx::query!(
//         "SELECT id, npub FROM users WHERE npub = $1",
//         pubkey_bech32
//     )
//     .fetch_one(pool.get_ref())
//     .await;

//     println!("{:?}", result);

//     match result {
//         Ok(user) => {
//             if let Some(stored_npub) = user.npub.as_ref() {
//                 if pubkey_bech32 == stored_npub {
//                     // Update room active flag
//                     let room_result = sqlx::query!(
//                         "UPDATE rooms SET active = TRUE WHERE room_id = $1",
//                         user.id
//                     )
//                     .execute(pool.get_ref())
//                     .await;

//                     if let Err(e) = room_result {
//                         eprintln!("Failed to update room_info.active: {:?}", e);
//                         return HttpResponse::InternalServerError()
//                             .body("Failed to update active status.");
//                     }

//                     // Generate JWT
//                     match create_jwt(user.id) {
//                         Ok(token) => {
//                             let cookie = Cookie::build("auth_token", token)
//                                 .path("/")
//                                 .http_only(true)
//                                 .same_site(SameSite::Lax)
//                                 .secure(false) // set to `true` in production with HTTPS
//                                 .expires(OffsetDateTime::now_utc() + Duration::hours(1))
//                                 .finish();

//                             HttpResponse::Ok()
//                                 .cookie(cookie)
//                                 .json(serde_json::json!({ "message": "Login successful" }))
//                         }
//                         Err(e) => {
//                             eprintln!("JWT error: {:?}", e);
//                             HttpResponse::InternalServerError().body("Failed to generate token.")
//                         }
//                     }
//                 } else {
//                     HttpResponse::Unauthorized().body("Invalid credentials.")
//                 }
//             } else {
//                 HttpResponse::Unauthorized().body("User has no public key.")
//             }
//         }
//         Err(sqlx::Error::RowNotFound) => {
//             HttpResponse::Unauthorized().body("Invalid credentials.")
//         }
//         Err(e) => {
//             eprintln!("Login DB error: {:?}", e);
//             HttpResponse::InternalServerError().body("Server error.")
//         }
//     }
// }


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
        claims.sub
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


// ===============Lawyer Metadata Verfication===============
pub async fn sign_lawyer(req: HttpRequest, mut event: web::Json<NostrEventPayload>) -> impl Responder {

    // Verify jwt token
    let claims = match check_auth(&req) {
        Ok(claims) => claims,
        Err(resp) => return resp, // Unauthorized if token is missing/invalid
    };

    println!("Received event: {:?}", event);
    
    // Add is_lawyer attribute to tags
    if let Err(e) = event.add_as_lawyer() {
        return HttpResponse::BadRequest()
            .body(format!("Error adding lawyer metadata: {}", e));
    }

    // CustomMetadata for signing the needed properties 
    let mut metadata = match event.to_custom_metadata_struct_with_sig() {
        Ok((metadata, _)) => metadata,
        Err(e) => return HttpResponse::InternalServerError().body(format!("Error converting metadata: {}", e))
    };


    let message_digest= match hash_metadata(&metadata) {
        Ok(hash) => hash,
        Err(e) => return HttpResponse::InternalServerError().body(format!("Error serializing custom metadata: {}", e))
    };


    // println!("hashed metadata: {:?}", hashed_metadata);

    
    let signature = sign_hash(&message_digest);

    let signature_string = hex::encode(signature.serialize());
    
    // Add the attestation tag
    metadata.tags.push(
        vec!["attestation".to_string(), "autodrafter_signature".to_string(), signature_string]
    );
    
    // Add the attributes and attestation tags on the event struct
    event.tags = metadata.tags;
    event.kind = 10777;
    
    // Respond to the client
    HttpResponse::Ok().json(event)
}

pub async fn verify_attribute(req: HttpRequest, mut event: web::Json<NostrEventPayload>) -> impl Responder {

    let (metadata, signature_string) = match event.to_custom_metadata_struct_with_sig() {
        Ok((metadata, signature)) => (metadata, signature),
        Err(e) => return HttpResponse::InternalServerError().body(format!("Error converting metadata: {}", e))
    };

    let metadata_digest= match hash_metadata(&metadata) {
        Ok(hash) => hash,
        Err(e) => return HttpResponse::InternalServerError().body(format!("Error serializing custom metadata: {}", e))
    };

    let (secp, key_pair) = create_secp();

    let signature = match secp256k1::schnorr::Signature::from_str(&signature_string) {
        Ok(signature) => signature,
        Err(e) => return HttpResponse::InternalServerError().body(format!("Error extracting signature: {}", e))
    };
    let (autodrafter_pubkey, _) = XOnlyPublicKey::from_keypair(&key_pair);

    match secp.verify_schnorr(&signature, &metadata_digest, &autodrafter_pubkey) {
        Ok(_) => {
            return HttpResponse::Ok().body("OK");
        },
        Err(e) => {
            return HttpResponse::InternalServerError().body(format!("Error extracting signature: {}", e));
        }
    };
    
}

fn hash_metadata(metadata: &CustomMetadata) -> Result<Message, Box<dyn std::error::Error>> {
    let metadata_string = match serde_json::to_string(metadata) {
        Ok(string) => string,
        Err(e) => return Err(Box::new(e))
    };

    // println!("metadata: {}", metadata_string);

    // Create digest from the metadata
    let hashed_metadata: [u8; 32] = Sha256::digest(metadata_string.as_bytes()).into();
    Ok(Message::from_digest(hashed_metadata))
}

fn sign_hash(message_digest: &Message) -> secp256k1::schnorr::Signature {

    let (secp, key_pair) = create_secp();

    // Sign digest
    let signature = secp.sign_schnorr(&message_digest, &key_pair);

    signature
    // convert to hex str
    // hex::encode(signature.serialize())
}

fn create_secp() -> (Secp256k1<All>, Keypair) {
    let secp = Secp256k1::new();

    let key_pair = {

        // Setup key in .env
        let sk_string = std::env::var("AUTODRAFTER_SECRET").expect("Autodrafter sk not set");
        let sk_str = sk_string.as_str();

        let sk = match SecpSecretKey::from_str(sk_str) {
            Ok(sk) => sk,
            Err(e) => panic!()
        };

        Keypair::from_secret_key(&secp, &sk)
    };
    (secp, key_pair)
}
