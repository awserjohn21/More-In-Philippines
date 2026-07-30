<<<<<<< HEAD
use actix_web::{web, HttpRequest, HttpResponse, ResponseError};
=======
use actix_web::{http::StatusCode, web, HttpRequest, HttpMessage, HttpResponse, Responder};
>>>>>>> origin/main

use std::{str::FromStr};
use bardecoder::{default_decoder};
use reqwest::Client;
use rand::{Rng};
use base64::{engine::general_purpose, Engine as _};
use nostr::prelude::*;
use secp256k1::{
    All, Keypair, Message, Secp256k1,
    SecretKey as SecpSecretKey, XOnlyPublicKey,
};
use sha2::{Digest, Sha256};
use scraper::{Html, Selector};
use tracing::{debug, error, warn};
use std::time::Duration as StdDuration;

use crate::components::errors::ApiError;

use crate::components::structs::auth::{
    Base64Request,
<<<<<<< HEAD
    Claims,
=======
>>>>>>> origin/main
    CustomMetadata,
    VerifyLoginRequest,
    ChallengeStore,
    InnerData,
    OuterResponse,
    Payload,
    NostrEventPayload,
    VerificationResponse,
    Claims,
    UserInfo,
};
use crate::components::database::database_query::create_room_for_user;
use crate::components::authentication::global_auth::{error_response, verify_challenge, get_or_create_user, issue_token, build_refresh_cookie, claims_from_req};

<<<<<<< HEAD
/// Whether the given user's account is Super-Admin-approved. No caching — every
/// call hits the DB directly.
async fn is_approved_lawyer(pool: &sqlx::PgPool, user_id: i32) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar!(
        r#"SELECT (approval_status = 'approved') AS "approved!" FROM users WHERE id = $1"#,
        user_id
    )
    .fetch_one(pool)
    .await
}

/// `middleware::from_fn` guard for scopes that require an *approved* lawyer.
///
/// Checks `claims.role == "lawyer"`, then `approval_status`, since a JWT gets
/// `role: "lawyer"` at login time regardless of approval state — without the
/// second check, a pending or rejected lawyer would pass identically to an
/// approved one.
///
/// Only proves the caller is an approved lawyer — it does NOT prove the caller
/// owns the specific resource in the URL path (e.g. a lawyer-owned approval
/// request). Handlers still need to bind ownership (e.g. `lawyer_id =
/// claims.user_id`) into their queries.
=======
/// Single source of truth for "is this user id an approved lawyer?".
///
/// `is_lawyer = true` is part of the predicate, not just `approval_status`: a row that
/// was never promoted to lawyer must not pass no matter what its approval_status says.
/// That matters because `get_or_create_user` inserts brand-new users as
/// (is_lawyer = false, approval_status = 'approved'), so any npub that hits
/// /login/verify_lawyer gets a role="lawyer" token whose status already reads
/// "approved". Filtering here means such a row yields no match and is denied.
///
/// Deliberately a live DB read rather than a JWT claim — `Claims.approval_status` is a
/// snapshot from login and won't reflect an approval (or a revocation) that happened
/// since the token was issued.
///
/// Returns `Ok(false)` for "definitively not approved" and `Err` for "couldn't tell";
/// callers must keep those distinct (403 vs. 500) and never collapse an error into a
/// deny-or-allow decision.
pub async fn is_approved_lawyer(pool: &sqlx::PgPool, user_id: i32) -> Result<bool, sqlx::Error> {
    let status = sqlx::query_scalar!(
        "SELECT approval_status FROM users WHERE id = $1 AND is_lawyer = true",
        user_id
    )
    .fetch_optional(pool)
    .await?;

    Ok(matches!(status, Some(s) if s == "approved"))
}

/// `middleware::from_fn` guard for scopes that require an *approved* lawyer.
///
/// Checks the caller's role is `lawyer`, then confirms the row is both `is_lawyer = true`
/// and `approval_status = 'approved'` via [`is_approved_lawyer`] — deliberately not
/// read from the JWT, since the token's claims are minted at login and won't reflect an
/// approval (or a promotion) that happened after the token was issued.
///
/// Only proves the caller is an approved lawyer — it does NOT prove the caller
/// owns the specific resource in the URL path (e.g. a lawyer-owned approval
/// request). Handlers still need to bind ownership (e.g. `lawyer_id = claims.user_id`)
/// into their queries.
>>>>>>> origin/main
///
/// Must be registered *before* `bearer_auth_middleware` in `.wrap()` order —
/// actix runs middleware in reverse-registration order, so
/// `.wrap(from_fn(require_approved_lawyer_role)).wrap(from_fn(bearer_auth_middleware))`
/// ensures bearer auth populates `Claims` first.
pub async fn require_approved_lawyer_role(
    req: actix_web::dev::ServiceRequest,
    next: actix_web::middleware::Next<impl actix_web::body::MessageBody + 'static>,
) -> Result<actix_web::dev::ServiceResponse<actix_web::body::BoxBody>, actix_web::Error> {
<<<<<<< HEAD
    let claims = match claims_from_req(req.request()) {
        Ok(c) => c,
        Err(e) => return Ok(req.into_response(e.error_response()).map_into_boxed_body()),
=======
    // Extract the claims
    let maybe_claims = req.extensions().get::<Claims>().cloned();
    let claims = match maybe_claims {
        Some(c) => c,
        None => {
            let resp = HttpResponse::Unauthorized().json(serde_json::json!({
                "error": "Authentication required",
                "code": "UNAUTHORIZED"
            }));
            return Ok(req.into_response(resp).map_into_boxed_body());
        }
>>>>>>> origin/main
    };

    // Verify lawyer role
    if claims.role != "lawyer" {
        warn!(user_id = claims.user_id, role = %claims.role, "[AUTH] approved-lawyer access denied (wrong role)");
<<<<<<< HEAD
        let resp = ApiError::Forbidden("Lawyer access required".into()).error_response();
        return Ok(req.into_response(resp).map_into_boxed_body());
    }

    let pool = match req.app_data::<web::Data<sqlx::PgPool>>() {
        Some(p) => p.clone(),
        None => {
            error!(user_id = claims.user_id, "[AUTH] missing PgPool app_data for approved-lawyer guard");
            let resp = ApiError::Internal("Server misconfiguration".into()).error_response();
=======
        let resp = error_response(StatusCode::FORBIDDEN, "Lawyer access required", "FORBIDDEN");
        return Ok(req.into_response(resp).map_into_boxed_body());
    }

    let pool = match req.app_data::<web::Data<sqlx::PgPool>>().cloned() {
        Some(pool) => pool,
        None => {
            error!(user_id = claims.user_id, "[AUTH] missing PgPool app_data for approved-lawyer guard");
            let resp = error_response(StatusCode::INTERNAL_SERVER_ERROR, "Server misconfiguration", "SERVER_ERROR");
>>>>>>> origin/main
            return Ok(req.into_response(resp).map_into_boxed_body());
        }
    };

    match is_approved_lawyer(pool.get_ref(), claims.user_id).await {
        Ok(true) => {}
        Ok(false) => {
            warn!(user_id = claims.user_id, "[AUTH] lawyer access denied (not approved)");
<<<<<<< HEAD
            let resp = ApiError::LawyerNotApproved("Lawyer account not yet approved".into()).error_response();
=======
            let resp = error_response(StatusCode::FORBIDDEN, "Lawyer account not yet approved", "LAWYER_NOT_APPROVED");
>>>>>>> origin/main
            return Ok(req.into_response(resp).map_into_boxed_body());
        }
        Err(e) => {
            error!(error = ?e, user_id = claims.user_id, "[AUTH] db error while checking lawyer approval status");
<<<<<<< HEAD
            let resp = ApiError::Db(e).error_response();
=======
            let resp = error_response(StatusCode::INTERNAL_SERVER_ERROR, "Failed to verify approval status", "SERVER_ERROR");
>>>>>>> origin/main
            return Ok(req.into_response(resp).map_into_boxed_body());
        }
    }

    next.call(req).await.map(|res| res.map_into_boxed_body())
}

/// Verifies a lawyer login request.
///
/// Similar to client login, but assigns the "lawyer" role. If the user is not
/// already marked as a lawyer in the DB, it returns a `needs_verification` status.
pub async fn verify_lawyer_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> Result<HttpResponse, ApiError> {
    tracing::info!(form_npub = %form.npub, "Verifying (lawyer) challenge for npub.");

<<<<<<< HEAD
    let mut challenges = store
        .challenges
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let challenge = match challenges.remove(&form.npub) {
        Some(ch) => ch,
        None => {
            return Err(ApiError::ChallengeNotFound("No challenge found or expired".into()));
        }
    };
    drop(challenges);

    if form.event.content != challenge {
        return Err(ApiError::ChallengeMismatch("Challenge mismatch".into()));
    }

    if !verify_signature(&form.event, &form.signature) {
        return Err(ApiError::InvalidSignature("Invalid signature".into()));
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
            debug!(user_id = user.id, npub = %user.npub, is_lawyer = user.is_lawyer, "user found");
            user
        }
        Ok(None) => {
            debug!(npub = %form.npub, "lawyer not found, inserting new user with is_lawyer=false");
            sqlx::query_as!(
                UserInfo,
                "INSERT INTO users (npub, is_lawyer, approval_status) VALUES ($1, false, 'approved') RETURNING id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url",
                form.npub
            )
            .fetch_one(pool.get_ref())
            .await
            .map_err(ApiError::Db)?
        }
        Err(e) => return Err(ApiError::Db(e)),
    };

    let access_token = create_jwt(user.npub.clone(), user.id, "lawyer".to_string(), TokenType::Access)
        .map_err(|e| {
            error!(error = ?e, user_id = user.id, "failed to create access token");
            ApiError::Internal("Failed to create access token".into())
        })?;

    let refresh_token = create_jwt(user.npub.clone(), user.id, "lawyer".to_string(), TokenType::Refresh)
        .map_err(|e| {
            error!(error = ?e, user_id = user.id, "failed to create refresh token");
            ApiError::Internal("Failed to create refresh token".into())
        })?;

    let jti = match extract_jti(&refresh_token).await {
        Some(jti) => jti,
        None => {
            error!(user_id = user.id, "failed to extract jti from refresh token");
            return Err(ApiError::Internal("Failed to extract JTI from refresh token".into()));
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
    .execute(pool.get_ref())
    .await
    .map_err(ApiError::Db)?;

    debug!(user_id = user.id, "access token stored successfully");

    // 🚨 Check lawyer status
=======
    // Challenge
    verify_challenge(&store, &form).await?;

    // Get/Create User
    let user = get_or_create_user(&pool, &form.npub).await?;

>>>>>>> origin/main
    if !user.is_lawyer {
        // User exists but needs verification — this is the one non-approved case that
        // legitimately needs a token, to authenticate into /admin/verification.
        let (access_token_str, refresh_token_str) = issue_token(&pool, &user, "lawyer").await?;
        let refresh_cookie = build_refresh_cookie(refresh_token_str, "refresh_token_lawyer");

        return Ok(HttpResponse::Ok()
            .cookie(refresh_cookie)
            .json(serde_json::json!({
                "status": "needs_verification",
                "message": "Lawyer verification required",
                "redirect_to": "/admin/verification",
                "npub": user.npub,
                "token": access_token_str
            })));
    }

    // ✅ Issue the token FIRST. Pending and rejected lawyers MUST receive a session 
    // so they can pass ProtectedRoute, reach /profile, and check their status or resubmit.
    // The `require_approved_lawyer_role` middleware protects the actual sensitive endpoints.
    let (access_token_str, refresh_token_str) = issue_token(&pool, &user, "lawyer").await?;
    let refresh_cookie = build_refresh_cookie(refresh_token_str, "refresh_token_lawyer");

    match user.approval_status.as_str() {
        "pending" => {
            return Ok(HttpResponse::Ok()
                .cookie(refresh_cookie)
                .json(serde_json::json!({
                "status": "pending_approval",
                "message": "Your account is pending Super Admin approval",
                "npub": user.npub,
                "token": access_token_str
            })));
        }
        "rejected" => {
            return Ok(HttpResponse::Ok()
                .cookie(refresh_cookie)
                .json(serde_json::json!({
                "status": "rejected",
                "message": "Your application was rejected",
                "feedback": user.rejection_feedback,
                "npub": user.npub,
                "token": access_token_str
            })));
        }
        _ => {} // "approved" — fall through to dashboard
    }

    // Activate room for verified lawyers. Failure here must not turn an otherwise valid
    // login into a 500 — log and continue, matching how promote_user treats a failed
    // create_room_for_user call.
    if let Err(e) = sqlx::query!("UPDATE rooms SET active = TRUE WHERE room_id = $1", user.id)
        .execute(pool.get_ref())
        .await
    {
        error!(error = ?e, user_id = user.id, "failed to activate room during lawyer login");
    }

    Ok(HttpResponse::Ok()
        .cookie(refresh_cookie)
        .json(serde_json::json!({
            "status": "ok",
            "message": "Lawyer login successful",
            "npub": user.npub,
            "token": access_token_str
        })))
}


/// Promotes a user to lawyer status by their npub.
///
/// Sets `is_lawyer = true` in the DB and creates a dedicated room for them.
/// Returns an error if the user is not found or is already a lawyer.
pub async fn promote_user(
    claims: Claims,
    pool: web::Data<sqlx::PgPool>,
) -> Result<HttpResponse, ApiError> {
    // Bearer token identity, not the request body — the caller can only ever
    // promote themselves, never an npub someone else supplies.
<<<<<<< HEAD
=======
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;
>>>>>>> origin/main

    // Lookup user
    debug!(npub = %claims.sub, "promoting user");
    let maybe_user = sqlx::query_as!(
        UserInfo,
        "SELECT id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url FROM users WHERE npub = $1",
        claims.sub
    )
    .fetch_optional(pool.get_ref())
    .await;

    let user = match maybe_user {
        Ok(Some(user)) => {
            tracing::info!(user_id = %user.id, user_npub = %user.npub, is_lawyer = %user.is_lawyer, "User found.");
            user
        }
        Ok(None) => {
            return Err(ApiError::NotFound("User not found".into()));
        }
        Err(e) => return Err(ApiError::Db(e)),
    };

    if user.is_lawyer {
        return Ok(HttpResponse::Ok().json(serde_json::json!({
            "status": "error",
            "message": "User is already a lawyer"
        })));
    }

    // Promote user to lawyer — set approval_status to pending (awaits Super Admin review)
    sqlx::query!("UPDATE users SET is_lawyer = TRUE, approval_status = 'pending' WHERE npub = $1", user.npub)
        .execute(pool.get_ref())
        .await
        .map_err(ApiError::Db)?;

    // Call create_user_room here
    if let Err(e) = create_room_for_user(pool.get_ref(), user.id, &user.npub).await {
        error!(error = ?e, user_id = user.id, npub = %user.npub, "error creating user room");
        // Log the error but still return success — the promotion itself succeeded.
    }

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "status": "ok",
        "message": "User promoted to lawyer"
    })))
}


/// Decodes a base64 image string and extracts QR code content.
///
/// Validates that the QR content matches the expected IBP verification URL.
fn decode_qr(base64_str: &str) -> Result<String, Box<dyn std::error::Error>> {
    // Strips any "data:<mime-type>;base64," prefix (png, jpeg, webp, etc.) — browsers set
    // the data URL's mime type from the file's extension/File.type, not its real encoding,
    // so this can't be hardcoded to one type. Falls back to the raw input unchanged when no
    // such prefix is present (e.g. already-raw base64, as sent by test_verify_id.sh).
    let base64_data = base64_str
        .split_once(";base64,")
        .map(|(_, data)| data)
        .unwrap_or(base64_str);

    debug!("decoding QR code");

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
                    warn!(text, "invalid QR code URL");
                }
            }
            Err(e) => warn!(error = %e, "failed to decode QR result"),
        }
    }

    Err("No valid QR code found".into())
}

/// Parsed lawyer details from a successful IBP verification page.
struct IbpVerificationData {
    name: String,
    roll_number: Option<String>,
    photo_url: Option<String>,
}

/// Parses the HTML returned by a successful (HTTP 200) IBP verification request.
///
/// Expects the lawyer's name in `h3.theme-large-title`, their photo URL in
/// `img.data-photo`'s `src` attribute, and their roll number inside a `.form-group`
/// whose first `label` reads "Roll Number". Matching by label text (rather than
/// positional index) tolerates IBP reordering the other fields (admission date,
/// chapter, issued-on) without breaking this parser.
fn parse_ibp_verification_html(html: &str) -> Result<IbpVerificationData, String> {
    let document = Html::parse_document(html);

    let name_selector = Selector::parse("h3.theme-large-title")
        .map_err(|e| format!("invalid name selector: {e}"))?;
    let name = document
        .select(&name_selector)
        .next()
        .map(|el| el.text().collect::<String>().trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or("name element not found")?;

    let photo_selector =
        Selector::parse("img.data-photo").map_err(|e| format!("invalid photo selector: {e}"))?;
    let photo_url = document
        .select(&photo_selector)
        .next()
        .and_then(|el| el.value().attr("src"))
        .map(str::to_string);

    let form_group_selector = Selector::parse(".form-group")
        .map_err(|e| format!("invalid form-group selector: {e}"))?;
    let label_selector = Selector::parse("label")
        .map_err(|e| format!("invalid label selector: {e}"))?;

    let mut roll_number = None;
    for group in document.select(&form_group_selector) {
        let labels: Vec<String> = group
            .select(&label_selector)
            .map(|el| el.text().collect::<String>().trim().to_string())
            .collect();
        if labels.first().map(String::as_str) == Some("Roll Number") {
            roll_number = labels.get(1).cloned();
        }
    }

    Ok(IbpVerificationData { name, roll_number, photo_url })
}

/// Fetches an IBP-hosted photo server-side and returns it as a base64 data URL.
///
/// Fetching server-side (rather than handing the client the raw `photo_url`) avoids a
/// cross-origin canvas when the photo is later compared via face-api.js, which draws the
/// image to a canvas for pixel access. Returns `None` on any failure — a missing photo does
/// not invalidate the rest of the verification, since name/roll_number are still useful.
///
/// Retries up to 3 times with a short backoff before giving up: IBP's photo endpoint has
/// been observed to fail transiently (network blips, momentary upstream slowness) even
/// when the same request succeeds moments later, so a single attempt understates how often
/// a usable photo is actually available.
async fn fetch_photo_as_base64(photo_url: &str) -> Option<String> {
    const MAX_ATTEMPTS: u32 = 3;

    for attempt in 1..=MAX_ATTEMPTS {
        match fetch_photo_as_base64_once(photo_url).await {
            Ok(data_url) => return Some(data_url),
            Err(e) => {
                warn!(%attempt, max_attempts = MAX_ATTEMPTS, %photo_url, err = %e, "IBP photo fetch attempt failed.");
                if attempt < MAX_ATTEMPTS {
                    tokio::time::sleep(StdDuration::from_millis(300 * attempt as u64)).await;
                }
            }
        }
    }

    None
}

/// A single, non-retrying attempt at fetching and base64-encoding the IBP photo.
async fn fetch_photo_as_base64_once(photo_url: &str) -> Result<String, String> {
    let client = Client::builder()
        .timeout(StdDuration::from_secs(10))
        .build()
        .map_err(|e| format!("failed to build IBP photo fetch client: {e}"))?;

    let response = client
        .get(photo_url)
        .send()
        .await
        .map_err(|e| format!("request error: {e}"))?;

    if !response.status().is_success() {
        return Err(format!("unexpected status {}", response.status()));
    }

    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("image/jpeg")
        .to_string();

    let bytes = response
        .bytes()
        .await
        .map_err(|e| format!("failed to read response bytes: {e}"))?;

    Ok(format!(
        "data:{content_type};base64,{}",
        general_purpose::STANDARD.encode(&bytes)
    ))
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
    debug!("requesting IBP API token");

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
pub async fn verify_id(req: web::Json<Base64Request>) -> Result<HttpResponse, ApiError> {
    debug!("verifying ID");

    let base_url = decode_qr(&req.data).map_err(|e| {
        error!(err = %e, "QR decode error");
        ApiError::BadRequest("Invalid QR code format".into())
    })?;

    let key = request_api()
        .await
        .map_err(|e| {
            error!(err = %e, "API key error");
            ApiError::Upstream("Failed to obtain verification token".into())
        })?;
    

    let client = Client::new();
    let response = client
        .get(base_url)
        .query(&[("key", key)])
        .send()
        .await
        .map_err(|e| {
            error!(err = %e, "Request error to IBP");
            ApiError::Upstream("Failed to reach IBP verification service".into())
        })?;

    match response.status().as_u16() {
        200 => {
            let body = response
                .text()
                .await
                .map_err(|e| {
                    error!(err = %e, "Failed to read IBP response body");
                    ApiError::Upstream("Invalid response from verification service".into())
                })?;

            let data = parse_ibp_verification_html(&body)
                .map_err(|e| {
                    error!(err = %e, "Failed to parse IBP verification page");
                    ApiError::Upstream("Failed to process verification data".into())
                })?;

            let photo_base64 = match &data.photo_url {
                Some(url) => fetch_photo_as_base64(url).await,
                None => None,
            };
            Ok(HttpResponse::Ok().json(VerificationResponse {
                valid: true,
                name: Some(data.name),
                roll_number: data.roll_number,
                photo_url: data.photo_url,
                photo_base64,
            }))
        }
        404 => Ok(HttpResponse::Ok().json(VerificationResponse {
            valid: false,
            name: None,
            roll_number: None,
            photo_url: None,
            photo_base64: None,
        })),
        other => {
            error!(status = other, "Unexpected status code from IBP");
            Err(ApiError::Upstream("Verification service returned an unexpected error".into()))
        }
    }
}


/// Digitally signs lawyer metadata for Nostr.
///
/// Hashes the custom metadata, adds attestation and other tags, and sets the event kind to 10777.
pub async fn sign_lawyer(
    mut event: web::Json<NostrEventPayload>,
) -> Result<HttpResponse, ApiError> {
    // Verify jwt token
    // let claims = match check_auth(&req) {
    //     Ok(claims) => claims,
    //     Err(resp) => return resp, // Unauthorized if token is missing/invalid
    // };

    debug!(event = ?event, "received event");

    // Add is_lawyer attribute to tags
    // if let Err(e) = event.add_as_lawyer() {
    //     return HttpResponse::BadRequest().body(format!("Error adding lawyer metadata: {}", e));
    // }

    // CustomMetadata for signing the needed properties
    let mut metadata = event
        .to_custom_metadata_struct_with_sig()
        .map_err(|e| {
            error!(err = %e, "Error converting metadata in sign_lawyer");
            ApiError::BadRequest("Invalid event metadata structure".into())
        })?
        .0;

    let message_digest = hash_metadata(&metadata).map_err(|e| {
        error!(error = ?e, "error serializing custom metadata");
        ApiError::Internal("Error serializing custom metadata".into())
    })?;

    let signature = sign_hash(&message_digest).map_err(|err| {
        error!(error = %err, "signing failed");
        ApiError::Internal("Signing failed".into())
    })?;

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
    Ok(HttpResponse::Ok().json(event))
}

/// Verifies the attestation signature on a lawyer metadata event.
///
/// Checks the signature against the AUTODRAFTER_SECRET's public key.
pub async fn verify_attribute(
    _req: HttpRequest,
    mut event: web::Json<NostrEventPayload>,
) -> Result<HttpResponse, ApiError> {
    let (metadata, signature_string) = event
        .to_custom_metadata_struct_with_sig()
        .map_err(|e| {
            error!(err = %e, "Error converting metadata in verify_attribute.");
            ApiError::BadRequest("Invalid event metadata structure".into())
        })?;

    let metadata_digest = hash_metadata(&metadata).map_err(|e| {
        error!(error = ?e, "error serializing custom metadata");
        ApiError::Internal("Error serializing custom metadata".into())
    })?;

    let (secp, key_pair) = create_secp().map_err(|err| {
        error!(error = %err, "AUTODRAFTER_SECRET invalid");
        ApiError::Internal("Server signing key is misconfigured".into())
    })?;

    let signature = secp256k1::schnorr::Signature::from_str(&signature_string)
        .map_err(|e| {
            error!(err = %e, "Error extracting signature");
            ApiError::BadRequest("Invalid signature format".into())
        })?;
    let (autodrafter_pubkey, _) = XOnlyPublicKey::from_keypair(&key_pair);

    match secp.verify_schnorr(&signature, &metadata_digest, &autodrafter_pubkey) {
        Ok(_) => Ok(HttpResponse::Ok().body("OK")),
        Err(e) => {
            error!(error = %e, "signature verification failed");
            Err(ApiError::Internal("Signature verification failed".into()))
        }
    }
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

#[cfg(test)]
mod ibp_verification_tests {
    use super::*;

    // Scrubbed copy of a real "record found" IBP verification page: name, roll number,
    // admission date, and chapter have been replaced with placeholder values, but the
    // surrounding markup/classes are unchanged from the live response.
    const IBP_HTML_FOUND: &str = r#"<!DOCTYPE html>
<html lang="en" class="h-100" style="background-color: white;">
<head>
    <meta charset="utf-8">
    <title>myIBP</title>
</head>
<body class="h-100">
<div class="container-fluid h-100">
    <div class="row d-flex h-100">
        <div class="col-lg-8 col-md-10 m-auto mx-auto">
            <div class="card">
                <div class="card-header" style="margin-bottom: 80px">
                    <div class="row align-items-center mt-4">
                        <h4 class="col-md-8 d-none d-md-block theme-tint theme-large-title font-weight-bold mx-auto text-center">LAWYER ID VERIFICATION</h4>
                    </div>
                    <div class="w-100 text-center position-absolute" style="left: 0; right: 0">
    <img class="data-photo" src="https://admin.myibp.ph/image?type=&filename=placeholder.png&file_type=png"
         width="162" height="164"
         style="object-fit: contain;" />
</div>                </div>
                <div class="card-body" style="background-color: var(--theme-tint)">
                    <div class="d-flex flex-column align-items-center theme-white">
                        <div style="height: 50px"></div>
<h3 class="theme-large-title font-weight-bold text-uppercase text-center">JUAN D. CRUZ</h3>
<div class="col-md-6 mx-auto">
    <div class="form-group d-flex align-items-center w-100">
        <label class="col-md-6 theme-footnote theme-white">Roll Number</label>
        <label class="col-md-6 theme-white theme-body">00000</label>
    </div>
    <div class="form-group d-flex align-items-center w-100">
        <label class="col-md-6 theme-footnote theme-white">Date Admitted to Bar</label>
        <label class="col-md-6 theme-white theme-body">January 1, 2000</label>
    </div>
    <div class="form-group d-flex align-items-center w-100">
        <label class="col-md-6 theme-footnote theme-white">IBP Chapter</label>
        <label class="col-md-6 theme-white theme-body">Sample Chapter</label>
    </div>
    <div class="form-group d-flex align-items-center w-100">
        <label class="col-md-6 theme-footnote theme-white">Issued On</label>
        <label class="col-md-6 theme-white theme-body">January 1, 2020</label>
    </div>
</div>
                    </div>
                </div>
            </div>
        </div>
    </div>
</div>
</body>
</html>"#;

    // Actual "record not found" IBP verification page (unmodified — contains no PII).
    const IBP_HTML_NOT_FOUND: &str = r#"<!DOCTYPE html>
<html lang="en">
    <head>
        <meta charset="utf-8">
        <title>myIBP</title>
    </head>
    <body>
        <div class="container body">
            <div class="main_container">
                <div class="wrapper wrapper-full-page">
    <div class="page-header error-page">
        <div class="content-center">
            <div class="row">
                <div class="col-md-12">
                    <h1 class="theme-darker">Page not found</h1>
                </div>
            </div>
        </div>
    </div>
</div>
            </div>
        </div>
    </body>
</html>"#;

    #[test]
    fn parses_found_page() {
        let data = parse_ibp_verification_html(IBP_HTML_FOUND)
            .expect("should parse a valid IBP verification page");

        assert_eq!(data.name, "JUAN D. CRUZ");
        assert_eq!(data.roll_number.as_deref(), Some("00000"));
        assert_eq!(
            data.photo_url.as_deref(),
            Some("https://admin.myibp.ph/image?type=&filename=placeholder.png&file_type=png")
        );
    }

    #[test]
    fn errors_on_not_found_page() {
        let result = parse_ibp_verification_html(IBP_HTML_NOT_FOUND);
        assert!(
            result.is_err(),
            "a 'Page not found' response should not parse as valid"
        );
    }
}

#[cfg(test)]
mod decode_qr_tests {
    use super::*;

    const QR_PNG_BYTES: &[u8] = include_bytes!("../../../assets/test/ibp_qr_test/qr_test.png");

    #[test]
    fn decodes_with_jpeg_data_url_prefix() {
        let b64 = format!(
            "data:image/jpeg;base64,{}",
            general_purpose::STANDARD.encode(QR_PNG_BYTES)
        );
        assert!(decode_qr(&b64).is_ok());
    }

    #[test]
    fn decodes_with_png_data_url_prefix() {
        // Regression test: browsers set the data URL's declared mime type from the
        // uploaded file's name/File.type, not its real encoding — a QR photo saved as
        // "photo.png" produces a "data:image/png;base64,..." prefix even if decode_qr
        // used to only strip the jpeg variant. That mismatch left the "data:image/png;
        // base64," text in the string handed to the base64 decoder, which fails on the
        // literal ':' in "data:" (byte 58, offset 4) — exactly the bug this guards against.
        let b64 = format!(
            "data:image/png;base64,{}",
            general_purpose::STANDARD.encode(QR_PNG_BYTES)
        );
        assert!(decode_qr(&b64).is_ok());
    }

    #[test]
    fn decodes_raw_base64_with_no_data_url_prefix() {
        // test_verify_id.sh sends raw base64 with no "data:...;base64," prefix at all.
        let b64 = general_purpose::STANDARD.encode(QR_PNG_BYTES);
        assert!(decode_qr(&b64).is_ok());
    }
}

#[cfg(test)]
mod ibp_photo_fetch_tests {
    use super::*;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    #[tokio::test]
    async fn returns_base64_data_url_on_success() {
        let server = MockServer::start().await;
        let fake_bytes = b"fake-image-bytes";

        Mock::given(method("GET"))
            .and(path("/photo.jpg"))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_body_bytes(fake_bytes.to_vec())
                    .insert_header("content-type", "image/jpeg"),
            )
            .mount(&server)
            .await;

        let url = format!("{}/photo.jpg", server.uri());
        let result = fetch_photo_as_base64(&url).await;

        let expected = format!(
            "data:image/jpeg;base64,{}",
            general_purpose::STANDARD.encode(fake_bytes)
        );
        assert_eq!(result, Some(expected));
    }

    #[tokio::test]
    async fn returns_none_on_non_success_status() {
        let server = MockServer::start().await;

        Mock::given(method("GET"))
            .and(path("/photo.jpg"))
            .respond_with(ResponseTemplate::new(404))
            .mount(&server)
            .await;

        let url = format!("{}/photo.jpg", server.uri());
        let result = fetch_photo_as_base64(&url).await;

        assert_eq!(result, None);
    }

    #[tokio::test]
    async fn returns_none_on_connection_error() {
        // Nothing listens on this address — the request itself should fail to send.
        let result = fetch_photo_as_base64("http://127.0.0.1:1/photo.jpg").await;
        assert_eq!(result, None);
    }

    #[tokio::test]
    async fn retries_and_succeeds_after_transient_failures() {
        let server = MockServer::start().await;
        let fake_bytes = b"fake-image-bytes";

        // First 2 requests hit this mock (transient failure); once its limit is used up,
        // matching falls through to the success mock below — reproducing a real IBP blip
        // that clears up within a couple of attempts.
        Mock::given(method("GET"))
            .and(path("/photo.jpg"))
            .respond_with(ResponseTemplate::new(500))
            .up_to_n_times(2)
            .mount(&server)
            .await;

        Mock::given(method("GET"))
            .and(path("/photo.jpg"))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_body_bytes(fake_bytes.to_vec())
                    .insert_header("content-type", "image/jpeg"),
            )
            .mount(&server)
            .await;

        let url = format!("{}/photo.jpg", server.uri());
        let result = fetch_photo_as_base64(&url).await;

        let expected = format!(
            "data:image/jpeg;base64,{}",
            general_purpose::STANDARD.encode(fake_bytes)
        );
        assert_eq!(result, Some(expected));
    }

    #[tokio::test]
    async fn gives_up_after_max_attempts_all_failing() {
        let server = MockServer::start().await;

        Mock::given(method("GET"))
            .and(path("/photo.jpg"))
            .respond_with(ResponseTemplate::new(500))
            .mount(&server)
            .await;

        let url = format!("{}/photo.jpg", server.uri());
        let result = fetch_photo_as_base64(&url).await;

        assert_eq!(result, None);
    }

    #[tokio::test]
    async fn defaults_to_jpeg_when_content_type_missing() {
        let server = MockServer::start().await;
        let fake_bytes = b"fake-image-bytes";

        Mock::given(method("GET"))
            .and(path("/photo.jpg"))
            .respond_with(ResponseTemplate::new(200).set_body_bytes(fake_bytes.to_vec()))
            .mount(&server)
            .await;

        let url = format!("{}/photo.jpg", server.uri());
        let result = fetch_photo_as_base64(&url).await;

        assert!(result.unwrap_or_default().starts_with("data:image/jpeg;base64,"));
    }
}
