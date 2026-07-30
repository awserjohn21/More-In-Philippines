use actix_web::{web, HttpResponse};
use actix_web::cookie::{Cookie, SameSite, time::{OffsetDateTime, Duration}};
use chrono::{DateTime, Utc, Duration as ChronoDuration};


<<<<<<< HEAD
use crate::components::enums::auth::TokenType;
use crate::components::errors::ApiError;
use crate::components::structs::auth::{
    VerifyLoginRequest,
    ChallengeStore,
    UserInfo
};
use crate::components::authentication::global_auth::{verify_signature, create_jwt, extract_jti};
=======
use crate::components::errors::ApiError;
use crate::components::structs::auth::{VerifyLoginRequest, ChallengeStore};
use crate::components::authentication::global_auth::{
    verify_challenge,
    get_or_create_user,
    issue_token,
    build_refresh_cookie,
};
>>>>>>> origin/main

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

<<<<<<< HEAD
    let mut challenges = store
        .challenges
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let challenge = match challenges.remove(&form.npub) {
        Some(ch) => ch,
        None => return Err(ApiError::ChallengeNotFound("No challenge found or expired".into())),
    };

    if form.event.content != challenge {
        return Err(ApiError::ChallengeMismatch("Challenge mismatch".into()));
    }

    if !verify_signature(&form.event, &form.signature) {
        return Err(ApiError::InvalidSignature("Invalid signature".into()));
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
                    return Err(ApiError::Db(e));
                }
            }
        }
        Err(e) => {
            eprintln!("DB error: {:?}", e);
            return Err(ApiError::Db(e));
        }
    };

    // Update rooms.active if needed
    let _ = sqlx::query!("UPDATE rooms SET active = TRUE WHERE room_id = $1", user.id)
=======
    verify_challenge(&store, &form).await?;
    let user = get_or_create_user(&pool, &form.npub).await?;

    // Tokens
    let (access_token_str, refresh_token_str) = issue_token(&pool, &user, "client").await?;

    // Cookie
    let refresh_cookie = build_refresh_cookie(refresh_token_str, "refresh_token_client");

    // Room Activation
    sqlx::query!("UPDATE rooms SET active = TRUE WHERE room_id = $1", user.id)
>>>>>>> origin/main
        .execute(pool.get_ref())
        .await?;

<<<<<<< HEAD
    let access_token = create_jwt(user.npub.clone(), user.id, "client".to_string(), TokenType::Access)
        .map_err(|_| ApiError::Internal("Failed to create access token".into()))?;

    let refresh_token = create_jwt(user.npub.clone(), user.id, "client".to_string(), TokenType::Refresh)
        .map_err(|_| ApiError::Internal("Failed to create refresh token".into()))?;

    let jti = match extract_jti(&refresh_token).await {
        Some(jti) => jti,
        None => {
            eprintln!("Failed to extract JTI from refresh token");
            return Err(ApiError::Internal("Failed to extract JTI from refresh token".into()));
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
            return Err(ApiError::Db(e));
        }
    };


=======
>>>>>>> origin/main
    Ok(HttpResponse::Ok()
        .cookie(refresh_cookie)
        .json(serde_json::json!({
            "message": "Login Successful",
            "npub": user.npub,
<<<<<<< HEAD
            "token": access_token
        })))
}
=======
            "token": access_token_str
        })))
}

>>>>>>> origin/main
