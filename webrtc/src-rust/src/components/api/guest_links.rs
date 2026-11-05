//! Lets a lawyer hand one person a link into their video room, no sign-up needed, and lets that
//! guest join, rejoin within 10 minutes of leaving, and keep their place while the page is open.
//! Fails as "This link was already used", "This link has expired" or "no longer works".
//! This runs when a lawyer makes, lists or cancels a guest link, or a guest opens one.

use actix_web::{web, HttpResponse};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::json;
use sqlx::{PgPool, Row};
use tracing::{error, info};

use crate::components::authentication::global_auth::{create_jwt, verify_challenge};
use crate::components::enums::auth::TokenType;
use crate::components::errors::ApiError;
use crate::components::services::guest_link::{
    clean_display_name, decide_redeem, guest_may_stay, hash_token, link_lifetime_hours, new_token,
    LinkFacts, Redeem, Refusal,
};
use crate::components::structs::auth::{ChallengeStore, Claims, VerifyLoginRequest};

pub const GUEST_ROLE: &str = "guest";

fn refused(r: Refusal) -> ApiError {
    ApiError::Coded {
        status: actix_web::http::StatusCode::GONE,
        code: r.code(),
        message: r.message().into(),
    }
}

fn db(e: sqlx::Error) -> ApiError {
    error!(error = ?e, "[guest-link] database error");
    ApiError::Db(e)
}

fn facts(row: &sqlx::postgres::PgRow) -> LinkFacts {
    LinkFacts {
        expires_at: row.get("expires_at"),
        guest_npub: row.get("guest_npub"),
        last_seen_at: row.get("last_seen_at"),
        closed: row.get::<Option<DateTime<Utc>>, _>("closed_at").is_some(),
    }
}

#[derive(Deserialize)]
pub struct CreateGuestLink {
    pub expires_in_hours: i64,
}

/// POST /api/guest_links — the token is returned once and only its hash is kept.
pub async fn create_guest_link(
    claims: Claims,
    pool: web::Data<PgPool>,
    body: web::Json<CreateGuestLink>,
) -> Result<HttpResponse, ApiError> {
    let hours = link_lifetime_hours(body.expires_in_hours)
        .ok_or_else(|| ApiError::BadRequest("expires_in_hours must be 1, 24 or 168".into()))?;
    let token = new_token();
    let row = sqlx::query(
        "INSERT INTO room_guest_links (room_id, token_hash, created_by, expires_at)
         SELECT room_id, $2, $1, now() + make_interval(hours => $3::int)
         FROM rooms WHERE room_id = $1
         RETURNING id, expires_at",
    )
    .bind(claims.user_id)
    .bind(hash_token(&token))
    .bind(hours as i32)
    .fetch_optional(pool.get_ref())
    .await
    .map_err(db)?
    .ok_or_else(|| ApiError::NotFound("You have no room yet.".into()))?;
    let id: i64 = row.get("id");
    info!(
        link_id = id,
        room_id = claims.user_id,
        hours,
        "[guest-link] created"
    );
    Ok(HttpResponse::Created().json(json!({
        "id": id,
        "token": token,
        "path": format!("/join/{token}"),
        "expires_at": row.get::<DateTime<Utc>, _>("expires_at"),
    })))
}

/// GET /api/guest_links — the caller's links that can still be used, newest first.
pub async fn list_guest_links(
    claims: Claims,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let rows = sqlx::query(
        "SELECT id, created_at, expires_at, used_at, last_seen_at, guest_npub, closed_at
         FROM room_guest_links
         WHERE room_id = $1 AND closed_at IS NULL
         ORDER BY created_at DESC LIMIT 50",
    )
    .bind(claims.user_id)
    .fetch_all(pool.get_ref())
    .await
    .map_err(db)?;
    let now = Utc::now();
    let links: Vec<_> = rows
        .iter()
        .filter_map(|r| {
            let f = facts(r);
            let status = match &f.guest_npub {
                None if now >= f.expires_at => return None,
                None => "unused",
                Some(npub) if guest_may_stay(&f, now, npub) => "in_use",
                Some(_) => return None,
            };
            Some(json!({
                "id": r.get::<i64, _>("id"),
                "created_at": r.get::<DateTime<Utc>, _>("created_at"),
                "expires_at": f.expires_at,
                "status": status,
            }))
        })
        .collect();
    Ok(HttpResponse::Ok().json(json!({ "links": links })))
}

/// DELETE /api/guest_links/{id} — only the room's own lawyer can cancel it.
pub async fn revoke_guest_link(
    claims: Claims,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    let id = path.into_inner();
    let guest = sqlx::query(
        "UPDATE room_guest_links SET closed_at = now(), closed_reason = 'revoked'
         WHERE id = $1 AND room_id = $2 AND closed_at IS NULL
         RETURNING guest_user_id",
    )
    .bind(id)
    .bind(claims.user_id)
    .fetch_optional(pool.get_ref())
    .await
    .map_err(db)?
    .ok_or_else(|| ApiError::NotFound("No open link with that id.".into()))?;
    if let Some(user_id) = guest.get::<Option<i32>, _>("guest_user_id") {
        deactivate_guest(pool.get_ref(), user_id).await?;
    }
    Ok(HttpResponse::NoContent().finish())
}

#[derive(Deserialize)]
pub struct RedeemGuestLink {
    pub token: String,
    #[serde(default)]
    pub display_name: String,
    /// The throwaway key's signed challenge, exactly as a normal login sends it.
    pub login: VerifyLoginRequest,
}

/// POST /api/guest/redeem — no bearer: the signed challenge proves the throwaway key, the
/// token proves the link. Locked row, so two people opening it at once cannot both win.
pub async fn redeem_guest_link(
    pool: web::Data<PgPool>,
    store: web::Data<ChallengeStore>,
    body: web::Json<RedeemGuestLink>,
) -> Result<HttpResponse, ApiError> {
    verify_challenge(&store, &body.login).await?;
    let npub = body.login.npub.clone();
    let mut tx = pool.begin().await.map_err(db)?;
    let row = sqlx::query(
        "SELECT id, room_id, expires_at, guest_npub, guest_user_id, last_seen_at, closed_at
         FROM room_guest_links WHERE token_hash = $1 FOR UPDATE",
    )
    .bind(hash_token(body.token.trim()))
    .fetch_optional(&mut *tx)
    .await
    .map_err(db)?
    .ok_or_else(|| refused(Refusal::Closed))?;
    let link_id: i64 = row.get("id");
    let room_id: i32 = row.get("room_id");
    let now = Utc::now();

    let user_id = match decide_redeem(&facts(&row), now, &npub) {
        Err(r) => return Err(refused(r)),
        Ok(Redeem::Rejoin) => row
            .get::<Option<i32>, _>("guest_user_id")
            .ok_or_else(|| refused(Refusal::Closed))?,
        Ok(Redeem::FirstUse) => {
            let user_id: i32 = sqlx::query_scalar(
                "INSERT INTO users (npub, role) VALUES ($1, 'guest') RETURNING id",
            )
            .bind(&npub)
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| {
                // A key that already has an account is not a throwaway one.
                if format!("{e:?}").contains("unique") {
                    ApiError::Conflict("Use a new guest key for this link.".into())
                } else {
                    db(e)
                }
            })?;
            sqlx::query(
                "UPDATE room_guest_links SET guest_user_id = $2, guest_npub = $3, used_at = now()
                 WHERE id = $1",
            )
            .bind(link_id)
            .bind(user_id)
            .bind(&npub)
            .execute(&mut *tx)
            .await
            .map_err(db)?;
            user_id
        }
    };
    sqlx::query("UPDATE room_guest_links SET last_seen_at = now() WHERE id = $1")
        .bind(link_id)
        .execute(&mut *tx)
        .await
        .map_err(db)?;
    tx.commit().await.map_err(db)?;

    let token = create_jwt(
        npub.clone(),
        user_id,
        GUEST_ROLE.into(),
        TokenType::Access,
        "approved".into(),
    )
    .map_err(|e| ApiError::Internal(format!("could not sign the guest session: {e}")))?;
    info!(link_id, room_id, user_id, "[guest-link] redeemed");
    Ok(HttpResponse::Ok().json(json!({
        "token": token,
        "room_id": room_id,
        "npub": npub,
        "display_name": clean_display_name(&body.display_name),
    })))
}

/// POST /api/guest/renew — the guest page's one-minute ping. Keeps the 10-minute window open
/// and hands back a fresh session; once the window has lapsed the link is closed for good.
pub async fn renew_guest_session(
    claims: Claims,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    if claims.role != GUEST_ROLE {
        return Err(ApiError::Forbidden(
            "Only a guest session can be renewed here.".into(),
        ));
    }
    let row = sqlx::query(
        "SELECT id, room_id, expires_at, guest_npub, last_seen_at, closed_at
         FROM room_guest_links WHERE guest_user_id = $1 ORDER BY id DESC LIMIT 1",
    )
    .bind(claims.user_id)
    .fetch_optional(pool.get_ref())
    .await
    .map_err(db)?
    .ok_or_else(|| refused(Refusal::Closed))?;
    let link_id: i64 = row.get("id");
    if !guest_may_stay(&facts(&row), Utc::now(), &claims.sub) {
        close_link(pool.get_ref(), link_id, "left").await?;
        deactivate_guest(pool.get_ref(), claims.user_id).await?;
        return Err(refused(Refusal::Closed));
    }
    sqlx::query("UPDATE room_guest_links SET last_seen_at = now() WHERE id = $1")
        .bind(link_id)
        .execute(pool.get_ref())
        .await
        .map_err(db)?;
    let token = create_jwt(
        claims.sub.clone(),
        claims.user_id,
        GUEST_ROLE.into(),
        TokenType::Access,
        "approved".into(),
    )
    .map_err(|e| ApiError::Internal(format!("could not sign the guest session: {e}")))?;
    Ok(HttpResponse::Ok().json(json!({ "token": token, "room_id": row.get::<i32, _>("room_id") })))
}

/// Whether a guest account may use `room_id` right now: its link is for that room and still open.
pub async fn guest_may_use_room(
    pool: &PgPool,
    claims: &Claims,
    room_id: i32,
) -> Result<bool, ApiError> {
    let row = sqlx::query(
        "SELECT expires_at, guest_npub, last_seen_at, closed_at FROM room_guest_links
         WHERE guest_user_id = $1 AND room_id = $2 ORDER BY id DESC LIMIT 1",
    )
    .bind(claims.user_id)
    .bind(room_id)
    .fetch_optional(pool)
    .await
    .map_err(db)?;
    Ok(row.is_some_and(|r| guest_may_stay(&facts(&r), Utc::now(), &claims.sub)))
}

/// Ending a session closes every guest link of the room, so none can be reused afterwards.
pub async fn close_room_guest_links(pool: &PgPool, room_id: i32) -> Result<(), sqlx::Error> {
    sqlx::query(
        "WITH closed AS (
             UPDATE room_guest_links SET closed_at = now(), closed_reason = 'session_ended'
             WHERE room_id = $1 AND closed_at IS NULL RETURNING guest_user_id)
         UPDATE users SET deactivated_at = now()
         WHERE id IN (SELECT guest_user_id FROM closed) AND role = 'guest'",
    )
    .bind(room_id)
    .execute(pool)
    .await?;
    Ok(())
}

async fn close_link(pool: &PgPool, link_id: i64, reason: &str) -> Result<(), ApiError> {
    sqlx::query(
        "UPDATE room_guest_links SET closed_at = now(), closed_reason = $2
         WHERE id = $1 AND closed_at IS NULL",
    )
    .bind(link_id)
    .bind(reason)
    .execute(pool)
    .await
    .map_err(db)?;
    Ok(())
}

async fn deactivate_guest(pool: &PgPool, user_id: i32) -> Result<(), ApiError> {
    sqlx::query("UPDATE users SET deactivated_at = now() WHERE id = $1 AND role = 'guest'")
        .bind(user_id)
        .execute(pool)
        .await
        .map_err(db)?;
    Ok(())
}
