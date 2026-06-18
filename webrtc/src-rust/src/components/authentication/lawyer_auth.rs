use actix_web::{http::StatusCode, web, HttpRequest, HttpResponse, Responder};

use jsonwebtoken::{encode, EncodingKey, Header, decode, DecodingKey, Validation};
use chrono;
use dotenv::dotenv;

use std::{env, str::FromStr};
use actix_web::cookie::{Cookie, SameSite, time::{OffsetDateTime, Duration}};
use bardecoder::{default_decoder};
use reqwest::Client;
use rand::{distributions::Alphanumeric, Rng};
use base64::{engine::general_purpose, Engine as _};
use chrono::{DateTime, Utc, Duration as ChronoDuration};
use nostr::prelude::*;
use secp256k1::{
    All, Keypair, Message, Secp256k1,
    SecretKey as SecpSecretKey, XOnlyPublicKey,
};
use sha2::{Digest, Sha256};

use crate::components::structs::auth::{
    Base64Request, 
    CustomMetadata,
    VerifyLoginRequest,
    ChallengeStore, 
    InnerData, 
    OuterResponse, 
    Payload, 
    NostrEventPayload,
    VerificationResponse,
    UserInfo,
    PromotionRequest
}; 
use crate::components::database::database_query::create_room_for_user;
use crate::components::authentication::global_auth::{verify_signature, create_jwt, extract_jti};
use crate::components::enums::auth::TokenType;

fn error_response(status: StatusCode, error: &str, code: &str) -> HttpResponse {
    HttpResponse::build(status).json(serde_json::json!({
        "error": error,
        "code": code,
    }))
}

/// Verifies a lawyer login request.
/// 
/// Similar to client login, but assigns the "lawyer" role. If the user is not 
/// already marked as a lawyer in the DB, it returns a `needs_verification` status.
pub async fn verify_lawyer_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> impl Responder {
    println!("Verifying (lawyer) challenge for npub: {}", form.npub);

    let mut challenges = store
        .challenges
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let challenge = match challenges.remove(&form.npub) {
        Some(ch) => ch,
        None => {
            return error_response(
                StatusCode::UNAUTHORIZED,
                "No challenge found or expired",
                "CHALLENGE_NOT_FOUND",
            )
        }
    };

    if form.event.content != challenge {
        return error_response(
            StatusCode::UNAUTHORIZED,
            "Challenge mismatch",
            "CHALLENGE_MISMATCH",
        );
    }

    if !verify_signature(&form.event, &form.signature) {
        return error_response(
            StatusCode::UNAUTHORIZED,
            "Invalid signature",
            "INVALID_SIGNATURE",
        );
    }

    // 🔍 Lookup user
    let maybe_user = sqlx::query_as!(
        UserInfo,
        "SELECT id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url FROM users WHERE npub = $1",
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
                "INSERT INTO users (npub, is_lawyer, approval_status) VALUES ($1, false, 'approved') RETURNING id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url",
                form.npub
            )
            .fetch_one(pool.get_ref())
            .await
            {
                Ok(new_user) => new_user,
                Err(e) => {
                    eprintln!("Failed to insert new lawyer: {:?}", e);
                    return error_response(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "Failed to create user",
                        "USER_CREATE_FAILED",
                    );
                }
            }
        }
        Err(e) => {
            eprintln!("DB error: {:?}", e);
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "DB error",
                "DB_ERROR",
            );
        }
    };

    let access_token = match create_jwt (user.npub.clone(), user.id, "lawyer".to_string(), TokenType::Access) {
        Ok(token) => token,
        Err(_) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to create access token",
                "TOKEN_CREATION_FAILED",
            )
        }
    };

    let refresh_token = match create_jwt(user.npub.clone(), user.id, "lawyer".to_string(), TokenType::Refresh) {
        Ok(token) => token,
        Err(_) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to create refresh token",
                "REFRESH_TOKEN_CREATION_FAILED",
            )
        }
    };
    
    let jti = match extract_jti(&refresh_token).await {
        Some(jti) => jti,
        None => {
            eprintln!("Failed to extract JTI from refresh token");
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to extract JTI from refresh token",
                "REFRESH_TOKEN_JTI_FAILED",
            );
        }
    };

    // Always set cookie
    let access_cookie = Cookie::build("access_token", access_token.clone())
        .path("/")
        .http_only(true)
        .same_site(SameSite::None)
        .secure(true) // true in prod
        .expires(OffsetDateTime::now_utc() + Duration::hours(1))
        .finish();
    
    let refresh_cookie = Cookie::build("refresh_token_lawyer", refresh_token.clone())
        .path("/")
        .http_only(true)
        .same_site(SameSite::None)
        .secure(true) // true in prod
        .expires(OffsetDateTime::now_utc() + Duration::days(30))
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
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to insert refresh token",
                "REFRESH_TOKEN_STORE_FAILED",
            );
        }
    }

    // 🚨 Check lawyer status
    if !user.is_lawyer {
        // User exists but needs verification
        return HttpResponse::Ok()
            .cookie(access_cookie)
            .cookie(refresh_cookie)
            .json(serde_json::json!({
                "status": "needs_verification",
                "message": "Lawyer verification required",
                "redirect_to": "/admin/verification",
                "npub": user.npub,
                "token": access_token
            }));
    }
    // 🚨 Check approval status — blocks login until Super Admin approves
    match user.approval_status.as_str() {
        "pending" => {
            return HttpResponse::Ok()
                .cookie(access_cookie)
                .cookie(refresh_cookie)
                .json(serde_json::json!({
                    "status": "pending_approval",
                    "message": "Your account is pending Super Admin approval.",
                    "npub": user.npub,
                    "token": access_token
                }));
        }
        "rejected" => {
            return HttpResponse::Ok()
                .cookie(access_cookie)
                .cookie(refresh_cookie)
                .json(serde_json::json!({
                    "status": "rejected",
                    "message": "Your application was rejected.",
                    "feedback": user.rejection_feedback,
                    "npub": user.npub,
                    "token": access_token
                }));
        }
        _ => {} // "approved" — fall through to dashboard
    }
    // ✅ Verified lawyer login
    let _ = sqlx::query!("UPDATE rooms SET active = TRUE WHERE room_id = $1", user.id)
        .execute(pool.get_ref())
        .await;

    HttpResponse::Ok()
        .cookie(refresh_cookie)
        .json(serde_json::json!({
            "status": "ok",
            "message": "Lawyer login successful",
            "npub": user.npub,
            "token": access_token
        }))
}

/// Promotes a user to lawyer status by their npub.
/// 
/// Sets `is_lawyer = true` in the DB and creates a dedicated room for them.
/// Returns an error if the user is not found or is already a lawyer.
pub async fn promote_user(
    pool: web::Data<sqlx::PgPool>,
    form: web::Json<PromotionRequest>,
) -> impl Responder {
    // 🔍 Lookup user
    println!("Promoting user: {}", form.npub);
    let maybe_user = sqlx::query_as!(
        UserInfo,
        "SELECT id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url FROM users WHERE npub = $1",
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

    // ✅ Promote user to lawyer — set approval_status to pending (awaits Super Admin review)
    match sqlx::query!("UPDATE users SET is_lawyer = TRUE, approval_status = 'pending' WHERE npub = $1", user.npub)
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

/// Decodes a base64 image string and extracts QR code content.
/// 
/// Validates that the QR content matches the expected IBP verification URL.
fn decode_qr(base64_str: &str) -> Result<String, Box<dyn std::error::Error>> {
    println!("Striping base64 prefix...");

    let base64_data = base64_str
        .strip_prefix("data:image/jpeg;base64,")
        .unwrap_or(base64_str);

    println!("Decoding QR code: {}", base64_data);

    let decoded_data = general_purpose::STANDARD
        .decode(base64_data)
        .map_err(|e| format!("Invalid base64 image data: {e}"))?;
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

/// Returns a random 5-digit number (10000..99999) for IBP API.
fn generate_5_digits() -> u64 {
    let mut rng = rand::thread_rng();
    rng.gen_range(10000..99999)
}

/// Requests an access token from the IBP rest-api.
/// 
/// Used for subsequent ID verification requests.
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

/// Verifies a user's IBP ID via a scanned QR code image.
/// 
/// Decodes the QR, obtains an API key from IBP, and performs the verification request.
pub async fn verify_id(req: web::Json<Base64Request>) -> impl Responder {
    println!("Verifying ID...");

    let base_url = match decode_qr(&req.data) {
        Ok(url) => url,
        Err(e) => {
            return error_response(
                StatusCode::BAD_REQUEST,
                &format!("QR decode error: {e}"),
                "INVALID_QR_IMAGE",
            )
        }
    };

    let key = match request_api().await {
        Ok(k) => k,
        Err(e) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                &format!("API key error: {e}"),
                "IBP_API_KEY_ERROR",
            )
        }
    };

    let client = Client::new();
    let response = match client.get(base_url).query(&[("key", key)]).send().await {
        Ok(res) => res,
        Err(e) => {
            return error_response(
                StatusCode::BAD_GATEWAY,
                &format!("Request error: {e}"),
                "IBP_REQUEST_ERROR",
            )
        }
    };

    match response.status().as_u16() {
        200 => HttpResponse::Ok().json(VerificationResponse { valid: true }),
        404 => HttpResponse::Ok().json(VerificationResponse { valid: false }),
        other => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            &format!("Unexpected status code: {other}"),
            "IBP_UNEXPECTED_STATUS",
        ),
    }
}

/// Digitally signs lawyer metadata for Nostr.
/// 
/// Hashes the custom metadata, adds attestation and other tags, and sets the event kind to 10777.
pub async fn sign_lawyer(
    mut event: web::Json<NostrEventPayload>,
) -> impl Responder {
    // Verify jwt token
    // let claims = match check_auth(&req) {
    //     Ok(claims) => claims,
    //     Err(resp) => return resp, // Unauthorized if token is missing/invalid
    // };

    println!("Received event: {:?}", event);

    // Add is_lawyer attribute to tags
    // if let Err(e) = event.add_as_lawyer() {
    //     return HttpResponse::BadRequest().body(format!("Error adding lawyer metadata: {}", e));
    // }

    // CustomMetadata for signing the needed properties
    let mut metadata = match event.to_custom_metadata_struct_with_sig() {
        Ok((metadata, _)) => metadata,
        Err(e) => {
            return error_response(
                StatusCode::BAD_REQUEST,
                &format!("Error converting metadata: {e}"),
                "INVALID_METADATA",
            )
        }
    };

    let message_digest = match hash_metadata(&metadata) {
        Ok(hash) => hash,
        Err(e) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                &format!("Error serializing custom metadata: {e}"),
                "METADATA_SERIALIZATION_FAILED",
            )
        }
    };

    // println!("hashed metadata: {:?}", hashed_metadata);

    let signature = match sign_hash(&message_digest) {
        Ok(signature) => signature,
        Err(err) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                &err,
                "SIGNING_FAILED",
            )
        }
    };

    let signature_string = hex::encode(signature.serialize());

    // Add the verified_by tag (npub who verified)
    metadata.tags.push(vec![
        "verified_by".to_string(),
        "npub1q4eg9xkd2mck5wkk90dhwrmw0pqxd503rtqhdak4z9ejjr74sgnsksx0f9".to_string(),
    ]);

    // Add the is_lawyer tag (verified lawyer)
    metadata.tags.push(vec![
        "attr".to_string(), 
        "is_lawyer".to_string(), 
        "true".to_string()
    ]);

    // Add the domain which it was verified
    metadata.tags.push(vec![
        "Domain:".to_string(),
        "localhost.test".to_string(),
    ]);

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

/// Verifies the attestation signature on a lawyer metadata event.
/// 
/// Checks the signature against the AUTODRAFTER_SECRET's public key.
pub async fn verify_attribute(
    req: HttpRequest,
    mut event: web::Json<NostrEventPayload>,
) -> impl Responder {
    let (metadata, signature_string) = match event.to_custom_metadata_struct_with_sig() {
        Ok((metadata, signature)) => (metadata, signature),
        Err(e) => {
            return error_response(
                StatusCode::BAD_REQUEST,
                &format!("Error converting metadata: {e}"),
                "INVALID_METADATA",
            )
        }
    };

    let metadata_digest = match hash_metadata(&metadata) {
        Ok(hash) => hash,
        Err(e) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                &format!("Error serializing custom metadata: {e}"),
                "METADATA_SERIALIZATION_FAILED",
            )
        }
    };

    let (secp, key_pair) = match create_secp() {
        Ok(result) => result,
        Err(err) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                &err,
                "AUTODRAFTER_SECRET_INVALID",
            )
        }
    };

    let signature = match secp256k1::schnorr::Signature::from_str(&signature_string) {
        Ok(signature) => signature,
        Err(e) => {
            return error_response(
                StatusCode::BAD_REQUEST,
                &format!("Error extracting signature: {e}"),
                "INVALID_SIGNATURE_FORMAT",
            )
        }
    };
    let (autodrafter_pubkey, _) = XOnlyPublicKey::from_keypair(&key_pair);

    match secp.verify_schnorr(&signature, &metadata_digest, &autodrafter_pubkey) {
        Ok(_) => {
            return HttpResponse::Ok().body("OK");
        }
        Err(e) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                &format!("Error extracting signature: {e}"),
                "SIGNATURE_VERIFICATION_FAILED",
            );
        }
    };
}

/// Hashes custom metadata for signing.
/// 
/// Serializes the metadata to JSON and returns a SHA256 digest.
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

/// Signs a message digest with the internal secret key.
fn sign_hash(message_digest: &Message) -> Result<secp256k1::schnorr::Signature, String> {
    let (secp, key_pair) = create_secp()?;

    // Sign digest
    Ok(secp.sign_schnorr(&message_digest, &key_pair))
}

/// Creates a Secp256k1 context and loads the keypair from environment variables.
fn create_secp() -> Result<(Secp256k1<All>, Keypair), String> {
    let secp = Secp256k1::new();

    let key_pair = {
        // Setup key in .env
        let sk_string = std::env::var("AUTODRAFTER_SECRET")
            .map_err(|_| "AUTODRAFTER_SECRET is not set".to_string())?;
        let sk_str = sk_string.as_str();

        let sk = match SecpSecretKey::from_str(sk_str) {
            Ok(sk) => sk,
            Err(e) => return Err(format!("AUTODRAFTER_SECRET is not a valid secp256k1 secret key: {e}")),
        };

        Keypair::from_secret_key(&secp, &sk)
    };
    Ok((secp, key_pair))
}
