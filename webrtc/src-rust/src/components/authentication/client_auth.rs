use actix_web::{http::StatusCode, web, HttpResponse, Responder};
use actix_web::cookie::{Cookie, SameSite, time::{OffsetDateTime, Duration}};
use chrono::{DateTime, Utc, Duration as ChronoDuration};


use crate::components::structs::auth::{VerifyLoginRequest, ChallengeStore};
use crate::components::authentication::global_auth::{
    verify_challenge,
    get_or_create_user,
    issue_token,
    build_refresh_cookie,
    AuthError
};

/// Verifies a client login request.
///
///
/// Validates the challenge and Nostr signature, upserts the user in the database,
/// activates their room, and issues access/refresh tokens.
pub async fn verify_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> Result<HttpResponse, AuthError> {
) -> Result<HttpResponse, AuthError> {
    println!("Verifying challenge for npub: {}", form.npub);

    verify_challenge(&store, &form).await?;
    let user = get_or_create_user(&pool, &form.npub).await?;

    // Tokens
    let (access_token_str, refresh_token_str) = issue_token(&pool, &user, "client").await?;

    // Cookie
    let refresh_cookie = build_refresh_cookie(refresh_token_str, "refresh_token_client");

    // Room Activation
    sqlx::query!("UPDATE rooms SET active = TRUE WHERE room_id = $1", user.id)
    verify_challenge(&store, &form).await?;
    let user = get_or_create_user(&pool, &form.npub).await?;

    // Tokens
    let (access_token_str, refresh_token_str) = issue_token(&pool, &user, "client").await?;

    // Cookie
    let refresh_cookie = build_refresh_cookie(refresh_token_str, "refresh_token_client");

    // Room Activation
    sqlx::query!("UPDATE rooms SET active = TRUE WHERE room_id = $1", user.id)
        .execute(pool.get_ref())
        .await?;
        .await?;

    Ok(HttpResponse::Ok()
    Ok(HttpResponse::Ok()
        .cookie(refresh_cookie)
        .json(serde_json::json!({
            "message": "Login Successful",
            "npub": user.npub,
            "token": access_token_str
        })))
            "token": access_token_str
        })))
}

