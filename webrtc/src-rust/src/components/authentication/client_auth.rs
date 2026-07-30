use actix_web::web;
use actix_web::HttpResponse;

use crate::components::authentication::global_auth::{
    build_refresh_cookie, get_or_create_user, issue_token, verify_challenge,
};
use crate::components::errors::ApiError;
use crate::components::services::account_lifecycle::ensure_account_active;
use crate::components::structs::auth::{ChallengeStore, VerifyLoginRequest};

/// Verifies a client login request.
///
/// Validates the challenge and Nostr signature, upserts the user in the database,
/// activates their room, and issues access/refresh tokens.
pub async fn verify_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> Result<HttpResponse, ApiError> {
    println!("Verifying challenge for npub: {}", form.npub);

    verify_challenge(&store, &form).await?;
    let user = get_or_create_user(&pool, &form.npub).await?;

    // A deactivated account keeps its row and its history but must not receive tokens.
    ensure_account_active(pool.get_ref(), user.id).await?;

    // Tokens
    let (access_token_str, refresh_token_str) = issue_token(&pool, &user, "client").await?;

    // Cookie
    let refresh_cookie = build_refresh_cookie(refresh_token_str, "refresh_token_client");

    // Room Activation
    sqlx::query!("UPDATE rooms SET active = TRUE WHERE room_id = $1", user.id)
        .execute(pool.get_ref())
        .await?;

    Ok(HttpResponse::Ok()
        .cookie(refresh_cookie)
        .json(serde_json::json!({
            "message": "Login Successful",
            "npub": user.npub,
            "token": access_token_str
        })))
}
