use actix_web::{error::InternalError, web, HttpRequest, HttpResponse, Responder};
use bcrypt::{hash, verify};
use chrono;
use dotenv::dotenv;
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};

use actix_web::cookie::{
    time::{Duration, OffsetDateTime},
    Cookie, SameSite,
};
use bardecoder::default_decoder;
use base64::{engine::general_purpose, Engine as _};
use rand::{distributions::Alphanumeric, Rng};
use reqwest::Client;
use std::{env, str::FromStr};

use nostr::prelude::*;

use secp256k1::{
    schnorr::Signature as SchnorrSignature, All, Keypair, Message, Secp256k1,
    SecretKey as SecpSecretKey, XOnlyPublicKey,
};
use sha2::{Digest, Sha256};

use crate::components::database::database_query::create_room_for_user;
use crate::components::structs::auth::{
    Base64Request,
    ChallengeQuery,
    ChallengeStore,
    Claims,
    CustomMetadata,
    InnerData,
    NostrEventPayload,
    // LoginRequest,
    OuterResponse,
    Payload,
    SignupRequest,
    UserInfo,
    VerificationResponse,
    VerifyLoginRequest,
};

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
fn create_jwt(npub: String, user_id: i32) -> Result<String, jsonwebtoken::errors::Error> {
    dotenv().ok();
    let jwt_secret_key = env::var("JWT_SECRET").expect("JWT_SECRET not set");
    println!("Using JWT_SECRET: {}", jwt_secret_key);

    let expiration = chrono::Utc::now()
        .checked_add_signed(chrono::Duration::hours(1))
        .unwrap()
        .timestamp() as usize;

    let claims = Claims {
        sub: npub,
        user_id: user_id,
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
    query: web::Query<ChallengeQuery>,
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
    println!(
        "Current challenges: {:?}",
        store.challenges.lock().unwrap().keys()
    );

    HttpResponse::Ok().json(serde_json::json!({"challenge": challenge}))
}

pub fn verify_signature(event: &NostrEventPayload, sig_hex: &str) -> bool {
    use secp256k1::{schnorr::Signature as SchnorrSignature, Message, Secp256k1, XOnlyPublicKey};
    use sha2::{Digest, Sha256};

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
            println!(
                "❌ Invalid bech32 pubkey (npub): {:?}, error: {:?}",
                event.pubkey, e
            );
            return false;
        }
    };

    // Step 3: Decode signature
    let sig_bytes = match hex::decode(sig_hex) {
        Ok(b) => b,
        Err(e) => {
            println!(
                "❌ Failed to decode signature hex: {:?}, error: {:?}",
                sig_hex, e
            );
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

    println!("DEBUG: form.npub = {}", form.npub);
    println!("DEBUG: form.event.pubkey = {}", form.event.pubkey);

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

    match create_jwt(user.npub.clone(), user.id) {
        Ok(token) => {
            let cookie = Cookie::build("auth_token", token)
                .path("/")
                .http_only(true)
                .same_site(SameSite::None)
                .secure(true) // set to true in prod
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

pub async fn verify_lawyer_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> impl Responder {
    println!("Verifying (lawyer) challenge for npub: {}", form.npub);

    let mut challenges = store.challenges.lock().unwrap();
    let challenge = match challenges.remove(&form.npub) {
        Some(ch) => ch,
        None => {
            return HttpResponse::Unauthorized().json(serde_json::json!({
                "status": "error",
                "message": "No challenge found or expired"
            }))
        }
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
            println!(
                "Lawyer not found, inserting new user with is_lawyer=false: {}",
                form.npub
            );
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
            "redirect_to": "/admin/signup",
            "npub": user.npub
        }));
    }

    // ✅ Normal lawyer login
    let _ = sqlx::query!("UPDATE rooms SET active = TRUE WHERE room_id = $1", user.id)
        .execute(pool.get_ref())
        .await;

    match create_jwt(user.npub.clone(), user.id) {
        Ok(token) => {
            let cookie = Cookie::build("auth_token", token)
                .path("/")
                .http_only(true)
                .same_site(SameSite::None)
                .secure(true) // set to true in prod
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

pub async fn logout_user(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> impl Responder {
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
        return HttpResponse::InternalServerError().body("Failed to update user status.");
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
        Err(e) => {
            return Err(
                actix_web::HttpResponse::Unauthorized().body(format!("Invalid token: {}", e))
            )
        }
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
        .form(&payload) // <-- just switch from .json() to .form()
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
        other => {
            HttpResponse::InternalServerError().body(format!("Unexpected status code: {}", other))
        }
    }
}

// ===============Lawyer Metadata Verfication===============
pub async fn sign_lawyer(
    req: HttpRequest,
    mut event: web::Json<NostrEventPayload>,
) -> impl Responder {
    // Verify jwt token
    let claims = match check_auth(&req) {
        Ok(claims) => claims,
        Err(resp) => return resp, // Unauthorized if token is missing/invalid
    };

    println!("Received event: {:?}", event);

    // Add is_lawyer attribute to tags
    if let Err(e) = event.add_as_lawyer() {
        return HttpResponse::BadRequest().body(format!("Error adding lawyer metadata: {}", e));
    }

    // CustomMetadata for signing the needed properties
    let mut metadata = match event.to_custom_metadata_struct_with_sig() {
        Ok((metadata, _)) => metadata,
        Err(e) => {
            return HttpResponse::InternalServerError()
                .body(format!("Error converting metadata: {}", e))
        }
    };

    let message_digest = match hash_metadata(&metadata) {
        Ok(hash) => hash,
        Err(e) => {
            return HttpResponse::InternalServerError()
                .body(format!("Error serializing custom metadata: {}", e))
        }
    };

    // println!("hashed metadata: {:?}", hashed_metadata);

    let signature = sign_hash(&message_digest);

    let signature_string = hex::encode(signature.serialize());

    // Add the attestation tag
    metadata.tags.push(vec![
        "attestation".to_string(),
        "autodrafter_signature".to_string(),
        signature_string,
    ]);

    // Add the attributes and attestation tags on the event struct
    event.tags = metadata.tags;
    event.kind = 10777;

    // Respond to the client
    HttpResponse::Ok().json(event)
}

pub async fn verify_attribute(
    req: HttpRequest,
    mut event: web::Json<NostrEventPayload>,
) -> impl Responder {
    let (metadata, signature_string) = match event.to_custom_metadata_struct_with_sig() {
        Ok((metadata, signature)) => (metadata, signature),
        Err(e) => {
            return HttpResponse::InternalServerError()
                .body(format!("Error converting metadata: {}", e))
        }
    };

    let metadata_digest = match hash_metadata(&metadata) {
        Ok(hash) => hash,
        Err(e) => {
            return HttpResponse::InternalServerError()
                .body(format!("Error serializing custom metadata: {}", e))
        }
    };

    let (secp, key_pair) = create_secp();

    let signature = match secp256k1::schnorr::Signature::from_str(&signature_string) {
        Ok(signature) => signature,
        Err(e) => {
            return HttpResponse::InternalServerError()
                .body(format!("Error extracting signature: {}", e))
        }
    };
    let (autodrafter_pubkey, _) = XOnlyPublicKey::from_keypair(&key_pair);

    match secp.verify_schnorr(&signature, &metadata_digest, &autodrafter_pubkey) {
        Ok(_) => {
            return HttpResponse::Ok().body("OK");
        }
        Err(e) => {
            return HttpResponse::InternalServerError()
                .body(format!("Error extracting signature: {}", e));
        }
    };
}

fn hash_metadata(metadata: &CustomMetadata) -> Result<Message, Box<dyn std::error::Error>> {
    let metadata_string = match serde_json::to_string(metadata) {
        Ok(string) => string,
        Err(e) => return Err(Box::new(e)),
    };

    // println!("metadata: {}", metadata_string);

    // Create digest from the metadata
    let hashed_metadata: [u8; 32] = Sha256::digest(metadata_string.as_bytes()).into();
    Ok(Message::from_digest(hashed_metadata))
}

fn sign_hash(message_digest: &Message) -> secp256k1::schnorr::Signature {
    let (secp, key_pair) = create_secp();

    // Sign digest
    secp.sign_schnorr(&message_digest, &key_pair)
}

fn create_secp() -> (Secp256k1<All>, Keypair) {
    let secp = Secp256k1::new();

    let key_pair = {
        // Setup key in .env
        let sk_string = std::env::var("AUTODRAFTER_SECRET").expect("Autodrafter sk not set");
        let sk_str = sk_string.as_str();

        let sk = match SecpSecretKey::from_str(sk_str) {
            Ok(sk) => sk,
            Err(e) => panic!(),
        };

        Keypair::from_secret_key(&secp, &sk)
    };
    (secp, key_pair)
}
