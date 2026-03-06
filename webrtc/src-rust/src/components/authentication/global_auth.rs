
use actix_web::{web, HttpResponse, Responder, HttpRequest};

use aws_config::default_provider::token;
use jsonwebtoken::{encode, EncodingKey, Header, decode, DecodingKey, Validation, errors::ErrorKind};
use chrono;
use dotenv::dotenv;
use uuid::Uuid;
use std::{env, str::FromStr};
use actix_web::cookie::{Cookie, SameSite, time::{Duration, OffsetDateTime}};
use rand::{distributions::Alphanumeric, Rng};
use nostr::prelude::*;

use crate::components::enums::auth::TokenType;

use crate::components::structs::auth::{
    ChallengeStore, 
    ChallengeQuery,
    Claims,  
    NostrEventPayload,
    SignupRequest, 
}; 
use crate::components::database::database_query::create_room_for_user;

/// Inserts a new user (npub, is_lawyer) into the database.
/// 
/// If the user is a lawyer, it also creates a dedicated room for them.
/// Returns a JSON response with the user's ID, name, and lawyer status.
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

/// Builds and signs a JWT for a user.
/// 
/// The token includes the npub, user_id, role, and token_type.
/// Access tokens expire in 1 hour, while refresh tokens expire in 30 days.
pub fn create_jwt(
    npub: String, 
    user_id: i32, 
    role: String, 
    token_type: TokenType
) -> Result<String, jsonwebtoken::errors::Error> {
    dotenv().ok();
    let jwt_secret_key = env::var("JWT_SECRET").expect("JWT_SECRET not set");
    println!("Using JWT_SECRET: {}", jwt_secret_key);

    let exp_hours = match token_type {
        TokenType::Access => 1,
        TokenType::Refresh => 24 * 30,
    };

    let expiration = chrono::Utc::now()
        .checked_add_signed(chrono::Duration::hours(exp_hours))
        .unwrap()
        .timestamp() as usize;


    let claims = Claims {
        sub: npub,
        user_id: user_id,
        role: role,
        token_type: match token_type {
            TokenType::Access => "access".to_string(),
            TokenType::Refresh => "refresh".to_string(),
        },
        jti: match token_type {
            TokenType::Access => None,
            TokenType::Refresh => Some(Uuid::new_v4().to_string())
        },
        exp: expiration,
    };

    println!("claims {:?}", claims);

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



/// Generates a random 32-char challenge, stores it by npub in ChallengeStore, returns `{ "challenge": "..." }`.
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

/// Verifies a Nostr event signature according to NIP-01.
/// 
/// Performs serialization, SHA256 hashing, and Schnorr verification.
/// Returns `true` if the signature is valid for the given event and public key.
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

/// Deactivates the user's room and logs them out.
/// 
/// Extracts user identity from the JWT, sets their room to inactive in the DB,
/// and clears the `refresh_token` cookie.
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

    let end_cookie = Cookie::build("refresh_token", "")
        .path("/")
        .http_only(true)
        .secure(false)
        .max_age(Duration::seconds(0))
        .finish();

    HttpResponse::Ok()
        .cookie(end_cookie)
        .json(serde_json::json!({ "message": "Logout successful" }))
}


/// Extracts and decodes JWT from refresh_token cookie. Returns Claims or Unauthorized response.
/// Extracts and decodes JWT from the `refresh_token` cookie.
/// 
/// Returns the decoded `Claims` or an `Unauthorized` response if the token is missing or invalid.
pub fn check_auth(req: &HttpRequest) -> Result<Claims, actix_web::HttpResponse> {
    // Fallback to cookie-based token (legacy / cookie flows)
    let cookie = match req.cookie("refresh_token") {
        Some(c) => c,
        None => return Err(actix_web::HttpResponse::Unauthorized().body("No authorization token")),
    };

    let secret = std::env::var("JWT_SECRET").unwrap_or_else(|_| "secret".into());


    let claims = match decode::<Claims>(
        cookie.value(),
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::default(),
    ) {
        Ok(token) => token.claims,
        Err(e) => {
            println!("Failed to decode JWT: {:?}", e);
            return Err(actix_web::HttpResponse::Unauthorized().body("Invalid token"))
        },
    };

    Ok(claims)
}

/// Validates the `Authorization: Bearer <token>` header.
/// 
/// Decodes the JWT and returns the user `Claims`. This does not fall back to cookies.
// pub fn check_auth_bearer(req: &HttpRequest) -> Result<Claims, actix_web::HttpResponse> {
//     if let Some(auth_header) = req.headers().get("Authorization") {
//         if let Ok(auth_str) = auth_header.to_str() {
//             if auth_str.to_lowercase().starts_with("bearer ") {
//                 let token = auth_str[7..].trim();
//                 let secret = std::env::var("JWT_SECRET").unwrap_or_else(|_| "secret".into());
//                 if let Ok(token_data) = decode::<Claims>(
//                     token,
//                     &DecodingKey::from_secret(secret.as_bytes()),
//                     &Validation::default(),
//                 ) {
//                     return Ok(token_data.claims);
//                 } else {
//                     return Err(actix_web::HttpResponse::Unauthorized().body("Invalid token"));
//                 }
//             }
//         }
//     }

//     Err(actix_web::HttpResponse::Unauthorized().body("Missing Authorization bearer token"))
// }

pub fn check_auth_bearer(req: &HttpRequest) -> Result<Claims, actix_web::HttpResponse> {
    if let Some(auth_header) = req.headers().get("Authorization") {
        if let Ok(auth_str) = auth_header.to_str() {
            if auth_str.to_lowercase().starts_with("bearer ") {
                let token = auth_str[7..].trim();
                let secret = std::env::var("JWT_SECRET").unwrap_or_else(|_| {
                    println!("[AUTH] WARNING: JWT_SECRET not set, falling back to default secret");
                    "secret".into()
                });

                match decode::<Claims>(
                    token,
                    &DecodingKey::from_secret(secret.as_bytes()),
                    &Validation::default(),
                ) {
                    Ok(token_data) => return Ok(token_data.claims),
                    Err(e) => {
                        match e.kind() {
                            ErrorKind::ExpiredSignature => {
                                println!("[AUTH] ERROR: token has expired");
                            }
                            ErrorKind::InvalidSignature => {
                                println!("[AUTH] ERROR: invalid signature — JWT_SECRET may be mismatched");
                            }
                            ErrorKind::InvalidToken => {
                                println!("[AUTH] ERROR: token is malformed — raw token: {:?}", token);
                            }
                            ErrorKind::InvalidIssuer => {
                                println!("[AUTH] ERROR: invalid issuer");
                            }
                            ErrorKind::InvalidAudience => {
                                println!("[AUTH] ERROR: invalid audience");
                            }
                            ErrorKind::InvalidSubject => {
                                println!("[AUTH] ERROR: invalid subject");
                            }
                            ErrorKind::ImmatureSignature => {
                                println!("[AUTH] ERROR: token not yet valid (nbf claim)");
                            }
                            ErrorKind::InvalidAlgorithm => {
                                println!("[AUTH] ERROR: algorithm mismatch");
                            }
                            ErrorKind::MissingRequiredClaim(claim) => {
                                println!("[AUTH] ERROR: missing required claim '{}'", claim);
                            }
                            ErrorKind::Base64(_) => {
                                println!("[AUTH] ERROR: base64 decode error — token may be corrupted");
                            }
                            ErrorKind::Json(e) => {
                                println!("[AUTH] ERROR: JSON deserialization error — {:?}", e);
                            }
                            ErrorKind::Utf8(e) => {
                                println!("[AUTH] ERROR: UTF-8 decode error — {:?}", e);
                            }
                            _ => {
                                println!("[AUTH] ERROR: unknown error — {:?}", e);
                            }
                        }
                        return Err(actix_web::HttpResponse::Unauthorized().body("Invalid token"));
                    }
                }
            } else {
                println!("[AUTH] WARNING: Authorization header does not start with 'Bearer ': {:?}", auth_str);
            }
        } else {
            println!("[AUTH] ERROR: Authorization header contains non-visible ASCII characters");
        }
    } else {
        println!("[AUTH] WARNING: Request missing Authorization header entirely");
    }

    Err(actix_web::HttpResponse::Unauthorized().body("Missing Authorization bearer token"))
}
/// Actix-web handler to verify a cookie-based JWT.
/// 
/// Returns a JSON response with user information if the token is valid.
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

/// Actix-web handler to verify a Bearer token.
/// 
/// Returns a JSON response with user information if the token is valid.
pub async fn verify_bearer(req: HttpRequest) -> impl Responder {
    let claims = match check_auth_bearer(&req) {
        Ok(claims) => claims,
        Err(resp) => return resp,
    };

    HttpResponse::Ok().json(serde_json::json!({
        "message": "Authorized access",
        "user_id": claims.sub,
        "role": claims.role
    }))
}

/// Decodes JWT and returns the `jti` claim if present (used for refresh token rotation).
pub async fn extract_jti(token: &str) -> Option<String> {
    println!("Extracting JTI from token: {}", token); // Debugging: Print the token
    
    let secret = std::env::var("JWT_SECRET").unwrap_or_else(|_| "secret".into());

    // Attempt to decode the JWT
    let decoded = decode::<Claims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),  // Ensure this matches the key used to sign the token
        &Validation::default(),
    );
    
    match decoded {
        Ok(token_data) => {
            // If decoding was successful, return the JTI claim
            println!("Decoded claims: {:?}", token_data.claims);  // Debugging: Print decoded claims
            token_data.claims.jti
        },
        Err(e) => {
            // If decoding failed, log the error
            eprintln!("Failed to decode token: {:?}", e);
            None
        }
    }
}

/// Handler for token refresh requests.
/// 
/// Validates the `refresh_token` cookie, checks its JTI against the database,
/// issues a new pair of access and refresh tokens (rotation), and updates the DB.
pub async fn refresh_token(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> impl Responder {
    
    // Read cookie
    let cookie = match req.cookie("refresh_token") {
        Some(c) => c,
        None => return HttpResponse::Unauthorized().body("No refresh token cookie"),
    };

    let token_str = cookie.value();

    println!("Refreshing token: {}", token_str);

    // Decode the token and validate
    let secret = std::env::var("JWT_SECRET").unwrap_or_else(|_| "secret".into());

    let token_data = match decode::<Claims>(
        token_str,
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::default(),
    ) {
        Ok(td) => td,
        Err(_) => return HttpResponse::Unauthorized().body("Invalid refresh token"),
    };

    let claims = token_data.claims;

    // Ensure this is a refresh token
    if claims.token_type != "refresh" {
        return HttpResponse::Unauthorized().body("Not a refresh token");
    }

    let user_id = claims.user_id;

    // Ensure JTI exists in token
    let jti = match claims.jti.clone() {
        Some(j) => j,
        None => return HttpResponse::Unauthorized().body("Missing JTI in token"),
    };

    // Verify JTI in DB
    let db_row = match sqlx::query!(
        "SELECT token_hash, expires_at FROM refresh_tokens WHERE user_id = $1",
        user_id as i64
    )
    .fetch_optional(pool.get_ref())
    .await
    {
        Ok(r) => r,
        Err(e) => {
            eprintln!("DB error when checking refresh token: {:?}", e);
            return HttpResponse::InternalServerError().body("DB error");
        }
    };

    let row = match db_row {
        Some(r) => r,
        None => return HttpResponse::Unauthorized().body("No refresh token stored"),
    };

    // compare jti
    if row.token_hash != jti {
        return HttpResponse::Unauthorized().body("Refresh token mismatch");
    }

    // check expiration using epoch to avoid sqlx mapping issues
    let now_ts = chrono::Utc::now().timestamp();
    // Fetch expires_at as epoch seconds (bigint) to avoid numeric mapping issues
    let expires_epoch_opt: Option<i64> = match sqlx::query_scalar!(
        "SELECT (EXTRACT(EPOCH FROM expires_at))::bigint FROM refresh_tokens WHERE user_id = $1",
        user_id as i64
    )
    .fetch_optional(pool.get_ref())
    .await
    {
        Ok(opt) => opt.flatten(),
        Err(e) => {
            eprintln!("DB error when reading expires_at: {:?}", e);
            return HttpResponse::InternalServerError().body("DB error");
        }
    };

    if let Some(exp_secs) = expires_epoch_opt {
        if exp_secs < now_ts {
            return HttpResponse::Unauthorized().body("Refresh token expired");
        }
    } else {
        return HttpResponse::Unauthorized().body("Refresh token expired");
    }

    // At this point, the refresh token is valid. Issue a new access token (and rotate refresh token).
    let npub = claims.sub.clone();
    let role = claims.role.clone();

    let new_access = match create_jwt(npub.clone(), user_id, role.clone(), crate::components::enums::auth::TokenType::Access) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("Failed to create access token: {:?}", e);
            return HttpResponse::InternalServerError().body("Failed to create access token");
        }
    };

    // Rotate refresh token: create new refresh JWT with new JTI
    let new_refresh = match create_jwt(npub.clone(), user_id, role.clone(), crate::components::enums::auth::TokenType::Refresh) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("Failed to create refresh token: {:?}", e);
            return HttpResponse::InternalServerError().body("Failed to create refresh token");
        }
    };

    let new_jti = match extract_jti(&new_refresh).await {
        Some(j) => j,
        None => {
            eprintln!("Failed to extract jti from new refresh token");
            return HttpResponse::InternalServerError().body("Failed to create refresh token");
        }
    };

    let expiration = chrono::Utc::now() + chrono::Duration::days(30);
    let created_at = chrono::Utc::now();

    // Update DB
    match sqlx::query!(
        "INSERT INTO refresh_tokens (user_id, token_hash, created_at, expires_at) VALUES ($1, $2, $3, $4) ON CONFLICT (user_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at",
        user_id as i64,
        new_jti,
        created_at,
        expiration
    )
    .execute(pool.get_ref())
    .await
    {
        Ok(_) => {}
        Err(e) => {
            eprintln!("Failed to update refresh token in DB: {:?}", e);
            return HttpResponse::InternalServerError().body("DB error");
        }
    }

    // Build refresh cookie
    // let use_https = std::env::var("USE_HTTPS").unwrap_or_else(|_| "true".into()) == "true";
    let refresh_cookie = Cookie::build("refresh_token", new_refresh.clone())
        .path("/")
        .http_only(true)
        .same_site(SameSite::None)
        .secure(true)
        .expires(OffsetDateTime::now_utc() + Duration::days(30))
        .finish();

    HttpResponse::Ok()
        .cookie(refresh_cookie)
        .json(serde_json::json!({"token": new_access}))
}



