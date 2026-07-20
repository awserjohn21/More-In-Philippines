use actix_web::{http::StatusCode, web, HttpResponse, Responder};
use actix_web::cookie::{Cookie, SameSite, time::{OffsetDateTime, Duration}};
use chrono::{DateTime, Utc, Duration as ChronoDuration};


use crate::components::structs::auth::{VerifyLoginRequest, ChallengeStore};
use crate::components::authentication::global_auth::{
    verify_challenge,
    get_or_create_user,
    issue_token,
    build_auth_cookies
};

/// Verifies a client login request.
///
/// Validates the challenge and Nostr signature, upserts the user in the database,
/// activates their room, and issues access/refresh tokens.
pub async fn verify_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> HttpResponse {
    println!("Verifying challenge for npub: {}", form.npub);

    if let Err(err_response) = verify_challenge(&store, &form).await {return err_response;}

    let user = match get_or_create_user(&pool, &form.npub).await {
        Ok(u) => u,
        Err(err_response) => return err_response,
    };

    // Tokens
    let (access_token_str, refresh_token_str) = match issue_token(&pool, &user, "client").await{
        Ok(tokens) => tokens,
        Err(err_response) => return err_response,
    };

    // Cookies
    let (access_cookie, refresh_cookie) = build_auth_cookies(
        access_token_str.clone(),
        refresh_token_str,
        "refresh_token_client"
    );

    // Room Activation
    let _ = sqlx::query!("UPDATE rooms SET active = TRUE WHERE room_id = $1", user.id)
        .execute(pool.get_ref())
        .await;

    HttpResponse::Ok()
        .cookie(access_cookie)
        .cookie(refresh_cookie)
        .json(serde_json::json!({
            "message": "Login Successful",
            "npub": user.npub,
            "token": access_token_str
        }))
}
