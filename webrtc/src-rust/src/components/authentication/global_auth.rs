use actix_web::{
    dev::Payload, http::StatusCode, web, FromRequest, HttpMessage, HttpRequest, HttpResponse,
    Responder, ResponseError,
};

use std::future::{ready, Ready};
use actix_web::cookie::{
    time::{Duration, OffsetDateTime},
    Cookie, SameSite,
};
use chrono::{Duration as ChronoDuration, Utc};
use dotenv::dotenv;
use jsonwebtoken::{
    decode, encode, errors::ErrorKind, DecodingKey, EncodingKey, Header, Validation,
};
use nostr::prelude::*;
use rand::{distributions::Alphanumeric, Rng};
use serde_json::json;
use std::fmt;
use std::{env, str::FromStr};
use tracing::{debug, error, info, warn};
use uuid::Uuid;

use crate::components::enums::auth::TokenType;

use crate::components::database::database_query::create_room_for_user;
<<<<<<< HEAD
use crate::components::errors::ApiError;

=======
use crate::components::structs::auth::{
    ChallengeQuery, ChallengeStore, Claims, NostrEventPayload, SignupRequest, UserInfo,
    VerifyLoginRequest,
};
>>>>>>> fac87fad5 (Fixed errors)

/// Inserts a new user (npub, is_lawyer) into the database.
///
/// If the user is a lawyer, it also creates a dedicated room for them.
/// Returns a JSON response with the user's ID, name, and lawyer status.
pub async fn register_user(
    pool: web::Data<sqlx::PgPool>,
    form: web::Json<SignupRequest>,
) -> impl Responder {   
    let user_result = sqlx::query!(
        "
        INSERT INTO users (npub, is_lawyer, approval_status, profile_pic_url, live_check_photo)
        VALUES ($1, $2, CASE WHEN $2 THEN 'pending' ELSE 'approved' END, $3, $4)
        ON CONFLICT (npub)
        DO UPDATE SET
            is_lawyer = users.is_lawyer OR EXCLUDED.is_lawyer,
            approval_status = CASE
                WHEN NOT users.is_lawyer AND EXCLUDED.is_lawyer THEN 'pending'
                ELSE users.approval_status
            END,
            profile_pic_url = COALESCE(EXCLUDED.profile_pic_url, users.profile_pic_url),
            live_check_photo = COALESCE(EXCLUDED.live_check_photo, users.live_check_photo)
        RETURNING id, npub, is_lawyer
        ",
        form.npub,
        form.is_lawyer,
        form.profile_pic_url.as_deref(),
        form.live_check_photo.as_deref()
    )
    .fetch_one(pool.get_ref())
    .await;

    match user_result {
        Ok(user) => {
            if user.is_lawyer {
                if let Err(e) = create_room_for_user(pool.get_ref(), user.id, &user.npub).await {
                    error!(error = ?e, user_id = user.id, npub = %user.npub, "[AUTH] room creation failed during registration");
                    return HttpResponse::InternalServerError().json(serde_json::json!({
                        "error": "User registered, but failed to create room.",
                        "code": "ROOM_CREATE_FAILED"
                    }));
                }
            }

            if let Some(sid) = form.submission_id {
                let _ = sqlx::query!(
                    "UPDATE affidavit_screening_submissions SET lawyer_id = $1 WHERE id = $2 AND lawyer_id IS NULL",
                    user.id,
                    sid
                )
                .execute(pool.get_ref())
                .await;
            }

            info!(user_id = user.id, npub = %user.npub, is_lawyer = user.is_lawyer, "[AUTH] user registered");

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
            error!(error = ?e, npub = %form.npub, is_lawyer = form.is_lawyer, "[AUTH] user registration failed");
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to register user.",
                "code": "USER_REGISTER_FAILED"
            }))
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
    token_type: TokenType,
) -> Result<String, jsonwebtoken::errors::Error> {
    create_jwt_with_head(npub, user_id, role, token_type, false)
}

/// Same as [`create_jwt`], but also encodes whether the subject is the Head Tech Admin.
/// Route guards read `Claims.is_head` directly instead of round-tripping to the DB.
pub fn create_jwt_with_head(
    npub: String,
    user_id: i32,
    role: String,
    token_type: TokenType,
    is_head: bool,
) -> Result<String, jsonwebtoken::errors::Error> {
    dotenv().ok();
    let jwt_secret_key = env::var("JWT_SECRET").expect("JWT_SECRET not set");

    let token_type_label = match token_type {
        TokenType::Access => "access",
        TokenType::Refresh => "refresh",
    };

    let exp_hours = match token_type_label {
        "access" => 1,
        _ => 24 * 30,
    };

    let expiration = chrono::Utc::now()
        .checked_add_signed(chrono::Duration::hours(exp_hours))
        .unwrap()
        .timestamp() as usize;

    let claims = Claims {
        sub: npub,
        user_id: user_id,
        role: role,
        token_type: token_type_label.to_string(),
        jti: match token_type_label {
            "access" => None,
            _ => Some(Uuid::new_v4().to_string()),
        },
        is_head,
        exp: expiration,
    };

    debug!(
        user_id = claims.user_id,
        role = %claims.role,
        token_type = %claims.token_type,
        has_jti = claims.jti.is_some(),
        exp = claims.exp,
        "[AUTH] jwt claims prepared"
    );

    match encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(jwt_secret_key.as_bytes()),
    ) {
        Ok(token) => {
            info!(user_id = claims.user_id, token_type = %claims.token_type, "[AUTH] jwt token created");
            Ok(token)
        }
        Err(e) => {
            error!(error = ?e, user_id = claims.user_id, token_type = %claims.token_type, "[AUTH] jwt creation failed");
            Err(e)
        }
    }
}

/// Generates a random 32-char challenge, stores it by npub in ChallengeStore, returns `{ "challenge": "..." }`.
pub async fn get_challenge(
    store: web::Data<ChallengeStore>,
    query: web::Query<ChallengeQuery>,
) -> impl Responder {
    let challenge: String = rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(32)
        .map(char::from)
        .collect();

    let mut challenges = store.challenges.lock().unwrap();
    challenges.insert(query.npub.clone(), challenge.clone());

    let active_challenges = challenges.len();
    let challenge_keys: Vec<String> = challenges.keys().cloned().collect();
    drop(challenges);

    info!(
        npub = %query.npub,
        challenge_len = challenge.len(),
        active_challenges,
        "[AUTH] login challenge created for npub"
    );
    debug!(npubs = ?challenge_keys, "[AUTH] challenge store snapshot");

    HttpResponse::Ok().json(serde_json::json!({"challenge": challenge}))
}

/// Verifies a Nostr event signature according to NIP-01.
///
/// Performs serialization, SHA256 hashing, and Schnorr verification.
/// Returns `true` if the signature is valid for the given event and public key.
pub fn verify_signature(event: &NostrEventPayload, sig_hex: &str) -> bool {
    use secp256k1::{schnorr::Signature as SchnorrSignature, Message, Secp256k1, XOnlyPublicKey};
    use sha2::{Digest, Sha256};

    info!(
        pubkey = %event.pubkey,
        kind = event.kind,
        created_at = event.created_at,
        sig_len = sig_hex.len(),
        "[NOSTR] signature verification started"
    );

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

    let hash = Sha256::digest(serialized.as_bytes());
    let hash_hex = hex::encode(&hash);

    debug!(pubkey = %event.pubkey, hash = %hash_hex, "[NOSTR] verification payload prepared");

    let message = match Message::from_digest_slice(&hash) {
        Ok(m) => m,
        Err(e) => {
            warn!(error = ?e, "[NOSTR] failed to parse message from hash");
            return false;
        }
    };

    // Step 2: Decode hex pubkey (not npub)
    let pubkey = match nostr::PublicKey::from_str(&event.pubkey) {
        Ok(pk) => pk,
        Err(e) => {
            warn!(pubkey = %event.pubkey, error = ?e, "[NOSTR] invalid public key");
            return false;
        }
    };

    // Step 3: Decode signature
    let sig_bytes = match hex::decode(sig_hex) {
        Ok(b) => b,
        Err(e) => {
            warn!(sig_len = sig_hex.len(), error = ?e, "[NOSTR] failed to decode signature hex");
            return false;
        }
    };

    let signature = match SchnorrSignature::from_slice(&sig_bytes) {
        Ok(sig) => sig,
        Err(e) => {
            warn!(error = ?e, "[NOSTR] failed to parse Schnorr signature");
            return false;
        }
    };

    // Step 4: Decode pubkey as XOnlyPublicKey
    let xonly_pubkey = match XOnlyPublicKey::from_slice(&pubkey.to_bytes()) {
        Ok(pk) => pk,
        Err(e) => {
            warn!(error = ?e, "[NOSTR] failed to convert pubkey to XOnly");
            return false;
        }
    };

    // Step 5: Verify the signature
    let secp = Secp256k1::verification_only();
    let result = secp.verify_schnorr(&signature, &message, &xonly_pubkey);

    match result {
        Ok(_) => {
            info!(pubkey = %event.pubkey, "[NOSTR] signature verified");
            true
        }
        Err(e) => {
            warn!(pubkey = %event.pubkey, error = ?e, "[NOSTR] signature verification failed");
            false
        }
    }
}

/// Maps a JWT `role` to the refresh-token cookie name set at login for that role.
///
/// Previously `logout_user` only distinguished `lawyer` vs. everything-else-is-`client`,
/// so a Super Admin logout cleared `refresh_token_client` (a no-op) and left
/// `refresh_token_super_admin` behind. Fixed here with an explicit arm per role, covering
/// the newly added Tech Admin role too.
fn refresh_cookie_name_for_role(role: &str) -> &'static str {
    match role {
        "lawyer" => "refresh_token_lawyer",
        "super_admin" => "refresh_token_super_admin",
        "tech_admin" => "refresh_token_tech_admin",
        _ => "refresh_token_client",
    }
}

/// Pulls the `Claims` inserted by `bearer_auth_middleware`. Safe to unwrap:
/// the middleware rejects the request before any handler it wraps runs if
/// the claims aren't present. Shared by every module whose routes are
/// wrapped with `bearer_auth_middleware` (chat REST handlers, this module's).
impl FromRequest for Claims {
    type Error = AuthError;
    type Future = Ready<Result<Self, Self::Error>>;

    fn from_request(req: &HttpRequest, _: &mut Payload) -> Self::Future {
        ready(
            req.extensions()
                .get::<Claims>()
                .cloned()
                .ok_or_else(|| AuthError::Unauthorized("Missing or invalid authentication context".to_string())),
        )
    }
}

pub fn claims_from_req(req: &HttpRequest) -> Claims {
    req.extensions().get::<Claims>().cloned().expect(
        "Claims missing from request extensions — is this route wrapped with bearer_auth_middleware?",
    )
}

/// Deactivates the user's room and logs them out.
///
/// Extracts user identity from the JWT, sets their room to inactive in the DB,
/// and clears the `refresh_token` cookie.
<<<<<<< HEAD
<<<<<<< HEAD
pub async fn logout_user(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
) -> Result<HttpResponse, ApiError> {
=======
pub async fn logout_user(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> impl Responder {
>>>>>>> fac87fad5 (Fixed errors)
    // Bearer token identity is validated by `bearer_auth_middleware` before this
    // handler runs; namespaced sessions send the access token in the Authorization
    // header, not the legacy refresh_token cookie that check_auth reads.
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };

    // Use claims.sub (user_id) to deactivate the room
    sqlx::query!(
=======
pub async fn logout_user(claims: Claims, pool: web::Data<sqlx::PgPool>) -> impl Responder {
    // Bearer token identity is validated by `bearer_auth_middleware` before this
    // handler runs; namespaced sessions send the access token in the Authorization
    // header, not the legacy refresh_token cookie that check_auth reads.
    let result = sqlx::query!(
>>>>>>> 4e114380a (use impl from request with claims)
        "UPDATE rooms SET active = FALSE WHERE room_id = $1",
        claims.user_id
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, user_id = claims.user_id, "[AUTH] failed to mark room inactive during logout");
<<<<<<< HEAD
        ApiError::Internal("Failed to update user status.".into())
    })?;
=======
        return HttpResponse::InternalServerError().body("Failed to update user status.");
    }
>>>>>>> fac87fad5 (Fixed errors)

    sqlx::query!(
        "DELETE FROM refresh_tokens WHERE user_id = $1",
        claims.user_id as i64
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, user_id = claims.user_id, "[AUTH] failed to revoke refresh token during logout");
<<<<<<< HEAD
        ApiError::Internal("Failed to clear login session.".into())
    })?;
=======
        return HttpResponse::InternalServerError().body("Failed to clear login session.");
    }
>>>>>>> fac87fad5 (Fixed errors)

    info!(user_id = claims.user_id, "[AUTH] user logged out");

    let refresh_cookie_name = refresh_cookie_name_for_role(&claims.role);

    let end_cookie = Cookie::build(refresh_cookie_name, "")
        .path("/")
        .http_only(true)
        .same_site(SameSite::None)
        .secure(true)
        .max_age(Duration::seconds(0))
        .expires(OffsetDateTime::now_utc() - Duration::seconds(1))
        .finish();

    Ok(HttpResponse::Ok()
        .cookie(end_cookie)
        .json(serde_json::json!({ "message": "Logout successful" })))
}

/// Extracts and decodes JWT from refresh_token cookie. Returns Claims or Unauthorized response.
/// Extracts and decodes JWT from the `refresh_token` cookie.
///
/// Returns the decoded `Claims` or an `Unauthorized` response if the token is missing or invalid.
pub fn check_auth(req: &HttpRequest) -> Result<Claims, actix_web::HttpResponse> {
    // Fallback to cookie-based token (legacy / cookie flows)
    let cookie = match req.cookie("refresh_token") {
        Some(c) => c,
        None => {
            warn!("[AUTH] refresh_token cookie missing");
            return Err(actix_web::HttpResponse::Unauthorized().body("No authorization token"));
        }
    };

    let secret = std::env::var("JWT_SECRET").unwrap_or_else(|_| "secret".into());

    let claims = match decode::<Claims>(
        cookie.value(),
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::default(),
    ) {
        Ok(token) => token.claims,
        Err(e) => {
            warn!(error = ?e, "[AUTH] failed to decode refresh_token cookie");
            return Err(actix_web::HttpResponse::Unauthorized().body("Invalid token"));
        }
    };

    debug!(user_id = claims.user_id, role = %claims.role, token_type = %claims.token_type, "[AUTH] cookie token validated");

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

/// Decodes and validates a raw access-token string into `Claims`.
///
/// Used where the token does not arrive in an `Authorization` header — notably
/// the chat WebSocket upgrade, which carries the access token as a `?token=`
/// query param because browsers cannot set headers on `new WebSocket(...)`.
/// Header-based callers should use [`check_auth_bearer`].
pub fn decode_access_token(token: &str) -> Result<Claims, jsonwebtoken::errors::Error> {
    let secret = std::env::var("JWT_SECRET").unwrap_or_else(|_| {
        warn!("[AUTH] JWT_SECRET not set, using fallback secret");
        "secret".into()
    });
    decode::<Claims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::default(),
    )
    .map(|data| data.claims)
}

pub fn check_auth_bearer(req: &HttpRequest) -> Result<Claims, ApiError> {
    if let Some(auth_header) = req.headers().get("Authorization") {
        if let Ok(auth_str) = auth_header.to_str() {
            if auth_str.to_lowercase().starts_with("bearer ") {
                let token = auth_str[7..].trim();
                let secret = std::env::var("JWT_SECRET").unwrap_or_else(|_| {
                    warn!("[AUTH] JWT_SECRET not set, using fallback secret");
                    "secret".into()
                });

                match decode::<Claims>(
                    token,
                    &DecodingKey::from_secret(secret.as_bytes()),
                    &Validation::default(),
                ) {
                    Ok(token_data) => {
                        debug!(user_id = token_data.claims.user_id, role = %token_data.claims.role, token_type = %token_data.claims.token_type, "[AUTH] bearer token validated");
                        return Ok(token_data.claims);
                    }
                    Err(e) => {
                        match e.kind() {
                            ErrorKind::ExpiredSignature => {
                                warn!("[AUTH] bearer token expired");
                            }
                            ErrorKind::InvalidSignature => {
                                warn!("[AUTH] bearer token has invalid signature");
                            }
                            ErrorKind::InvalidToken => {
                                warn!(token_len = token.len(), "[AUTH] bearer token is malformed");
                            }
                            ErrorKind::InvalidIssuer => {
                                warn!("[AUTH] bearer token has invalid issuer");
                            }
                            ErrorKind::InvalidAudience => {
                                warn!("[AUTH] bearer token has invalid audience");
                            }
                            ErrorKind::InvalidSubject => {
                                warn!("[AUTH] bearer token has invalid subject");
                            }
                            ErrorKind::ImmatureSignature => {
                                warn!("[AUTH] bearer token is not yet valid");
                            }
                            ErrorKind::InvalidAlgorithm => {
                                warn!("[AUTH] bearer token algorithm mismatch");
                            }
                            ErrorKind::MissingRequiredClaim(claim) => {
                                warn!(claim = %claim, "[AUTH] bearer token missing required claim");
                            }
                            ErrorKind::Base64(_) => {
                                warn!("[AUTH] bearer token base64 decode error");
                            }
                            ErrorKind::Json(e) => {
                                warn!(error = ?e, "[AUTH] bearer token JSON decode error");
                            }
                            ErrorKind::Utf8(e) => {
                                warn!(error = ?e, "[AUTH] bearer token UTF-8 decode error");
                            }
                            _ => {
                                warn!(error = ?e, "[AUTH] bearer token validation failed");
                            }
                        }
                        return Err(ApiError::Unauthorized("Invalid token".into()));
                    }
                }
            } else {
                warn!(header = %auth_str, "[AUTH] Authorization header is not a Bearer token");
            }
        } else {
            warn!("[AUTH] Authorization header contains invalid characters");
        }
    } else {
        warn!("[AUTH] request missing Authorization header");
    }

    Err(ApiError::Unauthorized("Missing Authorization bearer token".into()))
}

/// `middleware::from_fn` guard for scopes that should require a bearer token.
///
/// Runs `check_auth_bearer` once per request and stores the resulting `Claims`
/// in the request extensions for handlers to read, instead of each handler
/// calling `check_auth_bearer` itself. Short-circuits with the 401 response on
/// failure — `next` is never invoked and no handler code runs.
pub async fn bearer_auth_middleware(
    req: actix_web::dev::ServiceRequest,
    next: actix_web::middleware::Next<impl actix_web::body::MessageBody + 'static>,
) -> Result<actix_web::dev::ServiceResponse<actix_web::body::BoxBody>, actix_web::Error> {
    let claims = match check_auth_bearer(req.request()) {
        Ok(c) => c,
        Err(e) => return Ok(req.into_response(e.error_response()).map_into_boxed_body()),
    };
    req.extensions_mut().insert(claims);
    next.call(req).await.map(|res| res.map_into_boxed_body())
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
<<<<<<< HEAD
<<<<<<< HEAD
pub async fn verify_bearer(req: HttpRequest) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };

=======
/// For `role: "lawyer"`, also includes a fresh (not JWT-cached) `lawyer_approved`
/// flag so the frontend route guard reflects Super Admin approval immediately,
/// without waiting for the lawyer to re-login or refresh their token.
pub async fn verify_bearer(claims: Claims, pool: web::Data<sqlx::PgPool>) -> impl Responder {
>>>>>>> 080f80482 (gating lawyer access)
    let lawyer_approved = if claims.role == "lawyer" {
        let approval_status = sqlx::query_scalar!(
            "SELECT approval_status FROM users WHERE id = $1",
            claims.user_id
        )
        .fetch_optional(pool.get_ref())
        .await;

        match approval_status {
            Ok(Some(status)) => status == "approved",
            _ => false,
        }
    } else {
        true
    };

<<<<<<< HEAD
=======
pub async fn verify_bearer(claims: Claims) -> impl Responder {
>>>>>>> 4e114380a (use impl from request with claims)
=======
>>>>>>> 080f80482 (gating lawyer access)
    HttpResponse::Ok().json(serde_json::json!({
        "message": "Authorized access",
        "user_id": claims.sub,
        "role": claims.role,
        "lawyer_approved": lawyer_approved
    }))
}

/// Decodes JWT and returns the `jti` claim if present (used for refresh token rotation).
pub async fn extract_jti(token: &str) -> Option<String> {
    debug!(token_len = token.len(), "[AUTH] extracting jti from token");

    let secret = std::env::var("JWT_SECRET").unwrap_or_else(|_| "secret".into());

    // Attempt to decode the JWT
    let decoded = decode::<Claims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()), // Ensure this matches the key used to sign the token
        &Validation::default(),
    );

    match decoded {
        Ok(token_data) => {
            debug!(
                user_id = token_data.claims.user_id,
                has_jti = token_data.claims.jti.is_some(),
                exp = token_data.claims.exp,
                "[AUTH] token decoded for jti extraction"
            );
            token_data.claims.jti
        }
        Err(e) => {
            error!(error = ?e, token_len = token.len(), "[AUTH] failed to decode token for jti extraction");
            None
        }
    }
}

/// Handler for token refresh requests.
///
/// Validates the `refresh_token` cookie, checks its JTI against the database,
/// issues a new pair of access and refresh tokens (rotation), and updates the DB.
pub async fn refresh_token(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> Result<HttpResponse, ApiError> {
    let auth_context = req
        .headers()
        .get("X-Auth-Context")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_lowercase());

    let refresh_cookie_name = match auth_context.as_deref() {
        Some("lawyer") => "refresh_token_lawyer",
        Some("client") => "refresh_token_client",
        _ => {
            warn!("[AUTH] refresh request missing or invalid X-Auth-Context header");
            return Err(ApiError::Unauthorized("Missing auth context".into()));
        }
    };

    // Read cookie
    let cookie = match req.cookie(refresh_cookie_name) {
        Some(c) => c,
        None => {
<<<<<<< HEAD
            warn!(cookie = refresh_cookie_name, "[AUTH] refresh cookie missing");
            return Err(ApiError::Unauthorized("No refresh token cookie".into()));
=======
            warn!(
                cookie = refresh_cookie_name,
                "[AUTH] refresh cookie missing"
            );
            return HttpResponse::Unauthorized().body("No refresh token cookie");
>>>>>>> fac87fad5 (Fixed errors)
        }
    };

    let token_str = cookie.value();

    info!(
        token_len = token_str.len(),
        "[AUTH] refresh token request received"
    );

    // Decode the token and validate
    let secret = std::env::var("JWT_SECRET").unwrap_or_else(|_| "secret".into());

    let token_data = match decode::<Claims>(
        token_str,
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::default(),
    ) {
        Ok(td) => td,
        Err(e) => {
            warn!(error = ?e, "[AUTH] invalid refresh token");
            return Err(ApiError::Unauthorized("Invalid refresh token".into()));
        }
    };

    let claims = token_data.claims;

    // Ensure this is a refresh token
    if claims.token_type != "refresh" {
        warn!(user_id = claims.user_id, token_type = %claims.token_type, "[AUTH] non-refresh token used on refresh endpoint");
        return Err(ApiError::Unauthorized("Not a refresh token".into()));
    }

    let user_id = claims.user_id;

    // Ensure JTI exists in token
    let jti = match claims.jti.clone() {
        Some(j) => j,
        None => {
            warn!(user_id, "[AUTH] refresh token missing jti");
            return Err(ApiError::Unauthorized("Missing JTI in token".into()));
        }
    };

    // Verify JTI in DB
    let db_row = sqlx::query!(
        "SELECT token_hash, expires_at FROM refresh_tokens WHERE user_id = $1",
        user_id as i64
    )
    .fetch_optional(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "[AUTH] db error while checking refresh token");
        ApiError::Db(e)
    })?;

    let row = match db_row {
        Some(r) => r,
        None => {
            warn!(user_id, "[AUTH] no refresh token stored in db");
            return Err(ApiError::Unauthorized("No refresh token stored".into()));
        }
    };

    // compare jti
    if row.token_hash != jti {
        warn!(user_id, "[AUTH] refresh token mismatch");
        return Err(ApiError::Unauthorized("Refresh token mismatch".into()));
    }

    // check expiration using epoch to avoid sqlx mapping issues
    let now_ts = chrono::Utc::now().timestamp();
    // Fetch expires_at as epoch seconds (bigint) to avoid numeric mapping issues
    let expires_epoch_opt: Option<i64> = sqlx::query_scalar!(
        "SELECT (EXTRACT(EPOCH FROM expires_at))::bigint FROM refresh_tokens WHERE user_id = $1",
        user_id as i64
    )
    .fetch_optional(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "[AUTH] db error while reading refresh token expiry");
        ApiError::Db(e)
    })?
    .flatten();

    if let Some(exp_secs) = expires_epoch_opt {
        if exp_secs < now_ts {
            warn!(user_id, "[AUTH] refresh token expired");
            return Err(ApiError::Unauthorized("Refresh token expired".into()));
        }
    } else {
        warn!(user_id, "[AUTH] refresh token expiry missing");
        return Err(ApiError::Unauthorized("Refresh token expired".into()));
    }

    // At this point, the refresh token is valid. Issue a new access token (and rotate refresh token).
    let npub = claims.sub.clone();
    let role = claims.role.clone();

<<<<<<< HEAD
    let new_access = create_jwt(npub.clone(), user_id, role.clone(), crate::components::enums::auth::TokenType::Access)
        .map_err(|e| {
=======
    let new_access = match create_jwt(
        npub.clone(),
        user_id,
        role.clone(),
        crate::components::enums::auth::TokenType::Access,
    ) {
        Ok(t) => t,
        Err(e) => {
>>>>>>> fac87fad5 (Fixed errors)
            error!(error = ?e, user_id, "[AUTH] failed to create access token");
            ApiError::Internal("Failed to create access token".into())
        })?;

    // Rotate refresh token: create new refresh JWT with new JTI
<<<<<<< HEAD
    let new_refresh = create_jwt(npub.clone(), user_id, role.clone(), crate::components::enums::auth::TokenType::Refresh)
        .map_err(|e| {
=======
    let new_refresh = match create_jwt(
        npub.clone(),
        user_id,
        role.clone(),
        crate::components::enums::auth::TokenType::Refresh,
    ) {
        Ok(t) => t,
        Err(e) => {
>>>>>>> fac87fad5 (Fixed errors)
            error!(error = ?e, user_id, "[AUTH] failed to create refresh token");
            ApiError::Internal("Failed to create refresh token".into())
        })?;

    let new_jti = match extract_jti(&new_refresh).await {
        Some(j) => j,
        None => {
<<<<<<< HEAD
            error!(user_id, "[AUTH] failed to extract jti from new refresh token");
            return Err(ApiError::Internal("Failed to create refresh token".into()));
=======
            error!(
                user_id,
                "[AUTH] failed to extract jti from new refresh token"
            );
            return HttpResponse::InternalServerError().body("Failed to create refresh token");
>>>>>>> fac87fad5 (Fixed errors)
        }
    };

    let expiration = chrono::Utc::now() + chrono::Duration::days(30);
    let created_at = chrono::Utc::now();

    // Update DB
    sqlx::query!(
        "INSERT INTO refresh_tokens (user_id, token_hash, created_at, expires_at) VALUES ($1, $2, $3, $4) ON CONFLICT (user_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at",
        user_id as i64,
        new_jti,
        created_at,
        expiration
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "[AUTH] failed to update refresh token in db");
        ApiError::Db(e)
    })?;

    info!(user_id, "[AUTH] refresh token rotated successfully");

    // Build refresh cookie
    // let use_https = std::env::var("USE_HTTPS").unwrap_or_else(|_| "true".into()) == "true";
    let refresh_cookie_name = refresh_cookie_name_for_role(&role);

    let refresh_cookie = Cookie::build(refresh_cookie_name, new_refresh.clone())
        .path("/")
        .http_only(true)
        .same_site(SameSite::None)
        .secure(true)
        .expires(OffsetDateTime::now_utc() + Duration::days(30))
        .finish();

    Ok(HttpResponse::Ok()
        .cookie(refresh_cookie)
        .json(serde_json::json!({"token": new_access})))
}

/// Builds a `{error, code}` JSON response for handlers that don't go through `AuthError`.
pub fn error_response(status: StatusCode, error: &str, code: &str) -> HttpResponse {
    HttpResponse::build(status).json(serde_json::json!({
        "error": error,
        "code": code,
    }))
}

// Create enum for middleware
#[derive(Debug)]
pub enum AuthError {
    Database(sqlx::Error),
    TokenCreation(String),
    ChallengeNotFound,
    ChallengeMismatch,
    InvalidSignature,
    NotSuperAdmin,
    Unauthorized(String),
}

impl fmt::Display for AuthError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            AuthError::Database(e) => write!(f, "Database error: {}", e),
            AuthError::TokenCreation(msg) => write!(f, "Token creation error: {}", msg),
            AuthError::ChallengeNotFound => write!(f, "No Challenge found or expired"),
            AuthError::ChallengeMismatch => write!(f, "Challenge mismatch"),
            AuthError::InvalidSignature => write!(f, "Invalid signature"),
            AuthError::NotSuperAdmin => write!(f, "User is not a super admin"),
            AuthError::Unauthorized(msg) => write!(f, "Unauthorized: {}", msg),
        }
    }
}

impl ResponseError for AuthError {
    fn status_code(&self) -> StatusCode {
        match self {
            AuthError::Database(_) => StatusCode::INTERNAL_SERVER_ERROR,
            AuthError::TokenCreation(_) => StatusCode::INTERNAL_SERVER_ERROR,
            AuthError::ChallengeNotFound => StatusCode::UNAUTHORIZED,
            AuthError::ChallengeMismatch => StatusCode::UNAUTHORIZED,
            AuthError::InvalidSignature => StatusCode::UNAUTHORIZED,
            AuthError::NotSuperAdmin => StatusCode::FORBIDDEN,
            AuthError::Unauthorized(_) => StatusCode::UNAUTHORIZED,
        }
    }

    fn error_response(&self) -> HttpResponse {
        let (error_msg, code) = match self {
            AuthError::Database(_) => ("DB error", "DB_ERROR"),
            AuthError::TokenCreation(_) => ("Failed to create token", "TOKEN_CREATION_FAILED"),
            AuthError::ChallengeNotFound => {
                ("No Challenge found or expired", "CHALLENGE_NOT_FOUND")
            }
            AuthError::ChallengeMismatch => ("Challenge mismatch", "CHALLENGE_MISMATCH"),
            AuthError::InvalidSignature => ("Invalid signature", "INVALID_SIGNATURE"),
            AuthError::NotSuperAdmin => ("Not a super admin", "NOT_SUPER_ADMIN"),
            AuthError::Unauthorized(msg) => (msg.as_str(), "UNAUTHORIZED"),
        };

        HttpResponse::build(self.status_code()).json(json!({
            "error": error_msg,
            "code": code,
            "details": {},
        }))
    }
}

impl From<sqlx::Error> for AuthError {
    fn from(error: sqlx::Error) -> Self {
        // Note: 'from' should be lowercase
        tracing::error!("Database error occurred: {:?}", error);
        AuthError::Database(error)
    }
}

// Verify Challenge
pub async fn verify_challenge(
    store: &ChallengeStore,
    form: &VerifyLoginRequest,
) -> Result<(), AuthError> {
    println!("Verifying challenge for npub: {}", form.npub);

    let mut challenges = store
        .challenges
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    let challenge = challenges
        .remove(&form.npub)
        .ok_or(AuthError::ChallengeNotFound)?;

    if form.event.content != challenge {
        return Err(AuthError::ChallengeMismatch);
    }

    if !verify_signature(&form.event, &form.signature) {
        return Err(AuthError::InvalidSignature);
    }

    Ok(())
}

// Try lookup user by npub
pub async fn get_or_create_user(pool: &sqlx::PgPool, npub: &str) -> Result<UserInfo, AuthError> {
    if let Some(user) = sqlx::query_as!(
        UserInfo,
        "SELECT id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url FROM users WHERE npub = $1",
        npub
    )
    .fetch_optional(pool)
    .await?
    {
        return Ok(user);
    }

    // Create new user if non existent
    let new_user = sqlx::query_as!(
        UserInfo,
        "INSERT INTO users (npub, is_lawyer, approval_status) VALUES ($1, false, 'approved') RETURNING id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url",
        npub
    )
    .fetch_one(pool)
    .await?;

    Ok(new_user)
}

pub async fn issue_token(
    pool: &sqlx::PgPool,
    user: &UserInfo,
    role: &str,
) -> Result<(String, String), AuthError> {
    let access_token = create_jwt(
        user.npub.clone(),
        user.id,
        role.to_string(),
        TokenType::Access,
    )
    .map_err(|_| AuthError::TokenCreation("Failed to create access token".into()))?;

    let refresh_token = create_jwt(
        user.npub.clone(),
        user.id,
        role.to_string(),
        TokenType::Refresh,
    )
    .map_err(|_| AuthError::TokenCreation("Failed to create refresh token".into()))?;

    let jti = extract_jti(&refresh_token)
        .await
        .ok_or_else(|| AuthError::TokenCreation("Failed to extract JTI".into()))?;

    let expiration = Utc::now() + ChronoDuration::days(30);
    let created_at = Utc::now();

    sqlx::query!(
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
    .execute(pool)
    .await?;

    Ok((access_token, refresh_token))
}

/// Builds the refresh token cookie
pub fn build_refresh_cookie(refresh_token: String, refresh_cookie_name: &str) -> Cookie<'static> {
    Cookie::build(refresh_cookie_name.to_owned(), refresh_token)
        .path("/")
        .http_only(true)
        .same_site(SameSite::None)
        .secure(true)
        .expires(OffsetDateTime::now_utc() + Duration::hours(24 * 30))
        .finish()
}
