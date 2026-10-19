//! Tests for how a phone keeps its session: it asks for the refresh token in the login body
//! (`"client":"native"`) and sends it back in the refresh body, because it cannot hold the
//! browser's http-only cookie. A phone that fails here signs in from scratch on every call, or
//! reports "session expired" after five minutes.
//!
//! They need a Postgres with the schema loaded and `JWT_SECRET` set:
//! `DATABASE_URL=... JWT_SECRET=... cargo test --bins -- --ignored native_ web_login_ refresh_accepts_`

use actix_web::{http::StatusCode, test, web, App};
use nostr::{Keys, ToBech32};
use secp256k1::Message;
use sha2::{Digest, Sha256};
use sqlx::PgPool;

use crate::components::authentication::global_auth::{
    get_or_create_user, refresh_token as refresh_handler,
};
use crate::components::authentication::unified_auth::verify_unified_login;
use crate::components::structs::auth::ChallengeStore;

const CHALLENGE: &str = "native-session-test-challenge";

async fn local_pool() -> PgPool {
    let url = std::env::var("DATABASE_URL").expect("DATABASE_URL for the ignored DB tests");
    PgPool::connect(&url).await.unwrap()
}

fn signed_login_body(keys: &Keys, npub: &str, client: Option<&str>) -> serde_json::Value {
    let pubkey = keys.public_key().to_string();
    let created_at = 1_700_000_000u64;
    let tags: Vec<Vec<String>> = Vec::new();
    let serialized = serde_json::json!([0, pubkey, created_at, 22242, tags, CHALLENGE]).to_string();
    let message = Message::from_digest_slice(&Sha256::digest(serialized.as_bytes())).unwrap();
    let signature = keys.sign_schnorr(&message).unwrap().to_string();

    let mut body = serde_json::json!({
        "npub": npub,
        "signature": signature,
        "event": {
            "kind": 22242,
            "created_at": created_at,
            "tags": [],
            "content": CHALLENGE,
            "pubkey": pubkey,
        },
    });
    if let Some(client) = client {
        body["client"] = serde_json::json!(client);
    }
    body
}

/// One throwaway client account; `finish` deletes it so the local DB is left as found.
struct Fixture {
    pool: PgPool,
    keys: Keys,
    npub: String,
}

impl Fixture {
    async fn new() -> Self {
        let pool = local_pool().await;
        let keys = Keys::generate();
        let npub = keys.public_key().to_bech32().unwrap();
        get_or_create_user(&pool, &npub).await.unwrap();
        Self { pool, keys, npub }
    }

    async fn finish(self) {
        sqlx::query("DELETE FROM users WHERE npub = $1")
            .bind(&self.npub)
            .execute(&self.pool)
            .await
            .unwrap();
    }
}

macro_rules! test_app {
    ($fx:expr) => {{
        let store = web::Data::new(ChallengeStore::new());
        store
            .challenges
            .lock()
            .unwrap()
            .insert($fx.npub.clone(), CHALLENGE.to_string());
        test::init_service(
            App::new()
                .app_data(web::Data::new($fx.pool.clone()))
                .app_data(store)
                .route(
                    "/login/verify_unified",
                    web::post().to(verify_unified_login),
                )
                .route("/login/refresh", web::post().to(refresh_handler)),
        )
        .await
    }};
}

fn refresh_cookie_value(resp: &actix_web::dev::ServiceResponse) -> Option<String> {
    resp.response()
        .cookies()
        .find(|c| c.name() == "refresh_token_client" && !c.value().is_empty())
        .map(|c| c.value().to_string())
}

#[actix_web::test]
#[ignore]
async fn native_login_returns_refresh_token_in_body() {
    let fx = Fixture::new().await;
    let app = test_app!(fx);

    let resp = test::call_service(
        &app,
        test::TestRequest::post()
            .uri("/login/verify_unified")
            .set_json(signed_login_body(&fx.keys, &fx.npub, Some("native")))
            .to_request(),
    )
    .await;
    assert_eq!(resp.status(), StatusCode::OK);
    let cookie = refresh_cookie_value(&resp).expect("cookie is still set for native clients");
    let body: serde_json::Value = test::read_body_json(resp).await;

    assert_eq!(body["refresh_token"].as_str(), Some(cookie.as_str()));
    fx.finish().await;
}

#[actix_web::test]
#[ignore]
async fn web_login_omits_refresh_token_in_body() {
    let fx = Fixture::new().await;
    let app = test_app!(fx);

    let resp = test::call_service(
        &app,
        test::TestRequest::post()
            .uri("/login/verify_unified")
            .set_json(signed_login_body(&fx.keys, &fx.npub, None))
            .to_request(),
    )
    .await;
    assert_eq!(resp.status(), StatusCode::OK);
    assert!(refresh_cookie_value(&resp).is_some());
    let body: serde_json::Value = test::read_body_json(resp).await;

    assert!(body.get("refresh_token").is_none(), "{body}");
    fx.finish().await;
}

#[actix_web::test]
#[ignore]
async fn refresh_accepts_body_token_and_rotates() {
    let fx = Fixture::new().await;
    let app = test_app!(fx);

    let login = test::call_service(
        &app,
        test::TestRequest::post()
            .uri("/login/verify_unified")
            .set_json(signed_login_body(&fx.keys, &fx.npub, Some("native")))
            .to_request(),
    )
    .await;
    let login: serde_json::Value = test::read_body_json(login).await;
    let old = login["refresh_token"].as_str().unwrap().to_string();

    let refreshed = test::call_service(
        &app,
        test::TestRequest::post()
            .uri("/login/refresh")
            .set_json(serde_json::json!({ "refresh_token": old }))
            .to_request(),
    )
    .await;
    assert_eq!(refreshed.status(), StatusCode::OK);
    let refreshed: serde_json::Value = test::read_body_json(refreshed).await;
    assert!(refreshed["token"].as_str().is_some());
    let new = refreshed["refresh_token"].as_str().unwrap();
    assert_ne!(new, old);

    let replayed = test::call_service(
        &app,
        test::TestRequest::post()
            .uri("/login/refresh")
            .set_json(serde_json::json!({ "refresh_token": old }))
            .to_request(),
    )
    .await;
    assert_eq!(replayed.status(), StatusCode::UNAUTHORIZED);
    fx.finish().await;
}
