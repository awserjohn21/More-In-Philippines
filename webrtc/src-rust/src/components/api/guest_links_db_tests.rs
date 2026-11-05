//! DB-backed tests for opening a lawyer's guest link: one person per link, rejoin with the same
//! key, and refusal once the window or the link has closed. Failing here means a guest cannot get
//! in, or a second person can.
//!
//! They need a Postgres with the schema loaded and `JWT_SECRET` set:
//! `DATABASE_URL=... JWT_SECRET=... cargo test --bins guest_links_db_tests -- --ignored`

use actix_web::{http::StatusCode, test, web, App};
use nostr::{Keys, ToBech32};
use secp256k1::Message;
use sha2::{Digest, Sha256};
use sqlx::PgPool;

use crate::components::api::guest_links::redeem_guest_link;
use crate::components::services::guest_link::{hash_token, new_token};
use crate::components::structs::auth::ChallengeStore;

const CHALLENGE: &str = "guest-link-test-challenge";
// An approved lawyer with a room in the CI fixture.
const ROOM: i32 = 2413;

async fn pool() -> PgPool {
    PgPool::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap()
}

fn login(keys: &Keys) -> serde_json::Value {
    let npub = keys.public_key().to_bech32().unwrap();
    let pubkey = keys.public_key().to_string();
    let tags: Vec<Vec<String>> = Vec::new();
    let serialized =
        serde_json::json!([0, pubkey, 1_700_000_000u64, 42069, tags, CHALLENGE]).to_string();
    let message = Message::from_digest_slice(&Sha256::digest(serialized.as_bytes())).unwrap();
    serde_json::json!({
        "npub": npub,
        "signature": keys.sign_schnorr(&message).unwrap().to_string(),
        "event": {
            "kind": 42069, "created_at": 1_700_000_000u64, "tags": [],
            "content": CHALLENGE, "pubkey": pubkey,
        },
    })
}

async fn make_link(pool: &PgPool, expires_in: &str) -> (i64, String) {
    let token = new_token();
    let id: i64 = sqlx::query_scalar(&format!(
        "INSERT INTO room_guest_links (room_id, token_hash, created_by, created_at, expires_at)
         VALUES ($1, $2, $1, now() - interval '2 hours', now() + interval '{expires_in}')
         RETURNING id"
    ))
    .bind(ROOM)
    .bind(hash_token(&token))
    .fetch_one(pool)
    .await
    .unwrap();
    (id, token)
}

async fn redeem(pool: &PgPool, token: &str, keys: &Keys) -> (StatusCode, serde_json::Value) {
    let store = web::Data::new(ChallengeStore::new());
    let npub = keys.public_key().to_bech32().unwrap();
    store
        .challenges
        .lock()
        .unwrap()
        .insert(npub, CHALLENGE.to_string());
    let app = test::init_service(
        App::new()
            .app_data(web::Data::new(pool.clone()))
            .app_data(store)
            .route("/guest/redeem", web::post().to(redeem_guest_link)),
    )
    .await;
    let resp = test::call_service(
        &app,
        test::TestRequest::post()
            .uri("/guest/redeem")
            .set_json(serde_json::json!({
                "token": token, "display_name": "  Ana  ", "login": login(keys),
            }))
            .to_request(),
    )
    .await;
    let status = resp.status();
    (status, test::read_body_json(resp).await)
}

async fn cleanup(pool: &PgPool, link_id: i64) {
    let guest: Option<i32> =
        sqlx::query_scalar("SELECT guest_user_id FROM room_guest_links WHERE id = $1")
            .bind(link_id)
            .fetch_one(pool)
            .await
            .unwrap();
    sqlx::query("DELETE FROM room_guest_links WHERE id = $1")
        .bind(link_id)
        .execute(pool)
        .await
        .unwrap();
    if let Some(id) = guest {
        sqlx::query("DELETE FROM users WHERE id = $1")
            .bind(id)
            .execute(pool)
            .await
            .unwrap();
    }
}

#[actix_web::test]
#[ignore]
async fn the_first_person_gets_a_guest_session_and_a_second_is_refused() {
    let pool = pool().await;
    let (id, token) = make_link(&pool, "1 hour").await;
    let ana = Keys::generate();

    let (status, body) = redeem(&pool, &token, &ana).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["room_id"], ROOM);
    assert_eq!(body["display_name"], "Ana");
    let role: String = sqlx::query_scalar("SELECT role FROM users WHERE npub = $1")
        .bind(ana.public_key().to_bech32().unwrap())
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(role, "guest");

    let (status, body) = redeem(&pool, &token, &Keys::generate()).await;
    assert_eq!(status, StatusCode::GONE);
    assert_eq!(body["code"], "GUEST_LINK_USED");

    let (status, _) = redeem(&pool, &token, &ana).await;
    assert_eq!(status, StatusCode::OK, "the same key rejoins");
    cleanup(&pool, id).await;
}

#[actix_web::test]
#[ignore]
async fn an_unused_expired_link_and_a_closed_one_are_refused() {
    let pool = pool().await;
    let (expired, token) = make_link(&pool, "-1 minute").await;
    let (status, body) = redeem(&pool, &token, &Keys::generate()).await;
    assert_eq!(status, StatusCode::GONE);
    assert_eq!(body["code"], "GUEST_LINK_EXPIRED");
    cleanup(&pool, expired).await;

    let (closed, token) = make_link(&pool, "1 hour").await;
    sqlx::query(
        "UPDATE room_guest_links SET closed_at = now(), closed_reason = 'revoked' WHERE id = $1",
    )
    .bind(closed)
    .execute(&pool)
    .await
    .unwrap();
    let (status, body) = redeem(&pool, &token, &Keys::generate()).await;
    assert_eq!(status, StatusCode::GONE);
    assert_eq!(body["code"], "GUEST_LINK_CLOSED");
    cleanup(&pool, closed).await;
}

#[actix_web::test]
#[ignore]
async fn a_guest_gone_more_than_ten_minutes_cannot_rejoin() {
    let pool = pool().await;
    let (id, token) = make_link(&pool, "1 hour").await;
    let ana = Keys::generate();
    assert_eq!(redeem(&pool, &token, &ana).await.0, StatusCode::OK);
    sqlx::query(
        "UPDATE room_guest_links SET last_seen_at = now() - interval '11 minutes' WHERE id = $1",
    )
    .bind(id)
    .execute(&pool)
    .await
    .unwrap();

    let (status, body) = redeem(&pool, &token, &ana).await;
    assert_eq!(status, StatusCode::GONE);
    assert_eq!(body["code"], "GUEST_LINK_CLOSED");
    cleanup(&pool, id).await;
}
