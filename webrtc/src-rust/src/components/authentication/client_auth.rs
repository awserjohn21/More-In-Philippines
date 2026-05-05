use actix_web::{http::StatusCode, web, HttpResponse, Responder};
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

fn error_response(status: StatusCode, error: &str, code: &str) -> HttpResponse {
    HttpResponse::build(status).json(serde_json::json!({
        "error": error,
        "code": code,
    }))
}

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

    // Try lookup user by npub
    let maybe_user = sqlx::query_as!(
        UserInfo,
        "SELECT id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url FROM users WHERE npub = $1",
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
                "INSERT INTO users (npub, is_lawyer, approval_status) VALUES ($1, false, 'approved') RETURNING id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url",
                form.npub
            )
            .fetch_one(pool.get_ref())
            .await
            {
                Ok(new_user) => new_user,
                Err(e) => {
                    eprintln!("Failed to insert new user: {:?}", e);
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

    // Update rooms.active if needed
    let _ = sqlx::query!("UPDATE rooms SET active = TRUE WHERE room_id = $1", user.id)
        .execute(pool.get_ref())
        .await;

    let access_token = match create_jwt (user.npub.clone(), user.id, "client".to_string(), TokenType::Access) {
        Ok(token) => token,
        Err(_) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to create access token",
                "TOKEN_CREATION_FAILED",
            )
        }
    };

    let refresh_token = match create_jwt(user.npub.clone(), user.id, "client".to_string(), TokenType::Refresh) {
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

    let _access_cookie = Cookie::build("access_token", access_token.clone())
        .path("/")
        .http_only(true)
        .same_site(SameSite::None)
        .secure(true) // set to true in prod
        .expires(OffsetDateTime::now_utc() + Duration::hours(1))
        .finish();

    let refresh_cookie = Cookie::build("refresh_token_client", refresh_token)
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
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to insert refresh token",
                "REFRESH_TOKEN_STORE_FAILED",
            );
        }
    };


    HttpResponse::Ok()
        .cookie(refresh_cookie)
        .json(serde_json::json!({
            "message": "Login Successful",
            "npub": user.npub,
            "token": access_token
        }))
}