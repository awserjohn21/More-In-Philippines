//! DB-backed tests for a lawyer's ID papers sent for review: only the signed-in sender owns them,
//! and papers with no owner can be neither read nor changed. Failing here means a stranger could
//! see or alter another applicant's ID card, selfie or address.
//!
//! They need a Postgres with the schema loaded and `JWT_SECRET` set:
//! `DATABASE_URL=... JWT_SECRET=... cargo test --bins affidavit_screening_db_tests -- --ignored`

use actix_web::{http::StatusCode, test, web, App};
use nostr::{Keys, ToBech32};
use sqlx::PgPool;

use crate::components::api::affidavit_screening::{
    create_affidavit_submission, get_affidavit_submission, update_selfie_key,
};
use crate::components::authentication::global_auth::create_jwt;
use crate::components::enums::auth::TokenType;

async fn pool() -> PgPool {
    PgPool::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap()
}

struct Lawyer {
    id: i32,
    npub: String,
    token: String,
}

async fn lawyer(pool: &PgPool) -> Lawyer {
    let npub = Keys::generate().public_key().to_bech32().unwrap();
    let id: i32 =
        sqlx::query_scalar("INSERT INTO users (npub, role) VALUES ($1, 'lawyer') RETURNING id")
            .bind(&npub)
            .fetch_one(pool)
            .await
            .unwrap();
    sqlx::query("INSERT INTO lawyer_profiles (user_id) VALUES ($1)")
        .bind(id)
        .execute(pool)
        .await
        .unwrap();
    let token = create_jwt(
        npub.clone(),
        id,
        "lawyer".into(),
        TokenType::Access,
        "pending".into(),
    )
    .unwrap();
    Lawyer { id, npub, token }
}

async fn ownerless_submission(pool: &PgPool) -> i64 {
    sqlx::query_scalar(
        "INSERT INTO affidavit_screening_submissions
            (lawyer_id, affidavit_key, id_card_key, selfie_key, full_name, country, address, status)
         VALUES (NULL, 'test/affidavit', 'test/id-card', 'test/original-selfie',
                 'Someone Else', 'PH', 'Manila', 'pending')
         RETURNING id",
    )
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn cleanup(pool: &PgPool, full_name: &str, users: &[i32]) {
    sqlx::query("DELETE FROM affidavit_screening_submissions WHERE full_name = $1")
        .bind(full_name)
        .execute(pool)
        .await
        .unwrap();
    sqlx::query("DELETE FROM lawyer_profiles WHERE user_id = ANY($1)")
        .bind(users)
        .execute(pool)
        .await
        .unwrap();
    sqlx::query("DELETE FROM users WHERE id = ANY($1)")
        .bind(users)
        .execute(pool)
        .await
        .unwrap();
}

fn papers(full_name: &str, npub: Option<&str>) -> serde_json::Value {
    serde_json::json!({
        "npub": npub,
        "affidavit_key": "test/affidavit",
        "id_card_key": "test/id-card",
        "full_name": full_name,
        "country": "PH",
        "address": "Manila",
    })
}

async fn send_papers(
    pool: &PgPool,
    body: serde_json::Value,
    token: Option<&str>,
) -> (StatusCode, serde_json::Value) {
    let app = test::init_service(
        App::new()
            .app_data(web::Data::new(pool.clone()))
            .route("/submissions", web::post().to(create_affidavit_submission)),
    )
    .await;
    let mut req = test::TestRequest::post().uri("/submissions").set_json(body);
    if let Some(token) = token {
        req = req.insert_header(("Authorization", format!("Bearer {token}")));
    }
    let resp = test::call_service(&app, req.to_request()).await;
    let status = resp.status();
    let bytes = test::read_body(resp).await;
    (status, serde_json::from_slice(&bytes).unwrap_or_default())
}

async fn submissions_named(pool: &PgPool, full_name: &str) -> Vec<Option<i32>> {
    sqlx::query_scalar("SELECT lawyer_id FROM affidavit_screening_submissions WHERE full_name = $1")
        .bind(full_name)
        .fetch_all(pool)
        .await
        .unwrap()
}

#[actix_web::test]
#[ignore]
async fn an_unauthenticated_submission_is_refused_and_stores_nothing() {
    let pool = pool().await;
    let name = format!("unauthenticated-{}", Keys::generate().public_key());

    let (status, _) = send_papers(&pool, papers(&name, None), None).await;

    let stored = submissions_named(&pool, &name).await;
    cleanup(&pool, &name, &[]).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert!(stored.is_empty(), "stored {stored:?}");
}

#[actix_web::test]
#[ignore]
async fn a_signed_in_lawyer_still_creates_their_own_submission() {
    let pool = pool().await;
    let me = lawyer(&pool).await;
    let other = lawyer(&pool).await;
    let name = format!("own-{}", me.npub);

    let (own, _) = send_papers(&pool, papers(&name, Some(&me.npub)), Some(&me.token)).await;
    let (someone_elses, _) =
        send_papers(&pool, papers(&name, Some(&other.npub)), Some(&me.token)).await;

    let stored = submissions_named(&pool, &name).await;
    cleanup(&pool, &name, &[me.id, other.id]).await;
    assert_eq!(own, StatusCode::OK);
    assert_eq!(someone_elses, StatusCode::FORBIDDEN);
    assert_eq!(stored, vec![Some(me.id)]);
}

#[actix_web::test]
#[ignore]
async fn a_signed_in_submission_without_an_npub_belongs_to_the_sender() {
    let pool = pool().await;
    let me = lawyer(&pool).await;
    let name = format!("no-npub-{}", me.npub);

    let (status, _) = send_papers(&pool, papers(&name, None), Some(&me.token)).await;

    let stored = submissions_named(&pool, &name).await;
    cleanup(&pool, &name, &[me.id]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stored, vec![Some(me.id)]);
}

#[actix_web::test]
#[ignore]
async fn an_ownerless_submission_is_not_readable_by_id() {
    let pool = pool().await;
    let me = lawyer(&pool).await;
    let submission = ownerless_submission(&pool).await;
    let app = test::init_service(
        App::new()
            .app_data(web::Data::new(pool.clone()))
            .route("/submissions/{id}", web::get().to(get_affidavit_submission)),
    )
    .await;

    let resp = test::call_service(
        &app,
        test::TestRequest::get()
            .uri(&format!("/submissions/{submission}"))
            .insert_header(("Authorization", format!("Bearer {}", me.token)))
            .to_request(),
    )
    .await;

    let status = resp.status();
    sqlx::query("DELETE FROM affidavit_screening_submissions WHERE id = $1")
        .bind(submission)
        .execute(&pool)
        .await
        .unwrap();
    cleanup(&pool, "", &[me.id]).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[actix_web::test]
#[ignore]
async fn an_ownerless_submission_selfie_cannot_be_replaced() {
    let pool = pool().await;
    let me = lawyer(&pool).await;
    let submission = ownerless_submission(&pool).await;
    let app = test::init_service(App::new().app_data(web::Data::new(pool.clone())).route(
        "/submissions/{id}/selfie",
        web::patch().to(update_selfie_key),
    ))
    .await;

    let resp = test::call_service(
        &app,
        test::TestRequest::patch()
            .uri(&format!("/submissions/{submission}/selfie"))
            .insert_header(("Authorization", format!("Bearer {}", me.token)))
            .set_json(serde_json::json!({ "selfie_key": "test/attacker-selfie" }))
            .to_request(),
    )
    .await;

    let status = resp.status();
    let selfie: Option<String> =
        sqlx::query_scalar("SELECT selfie_key FROM affidavit_screening_submissions WHERE id = $1")
            .bind(submission)
            .fetch_one(&pool)
            .await
            .unwrap();
    sqlx::query("DELETE FROM affidavit_screening_submissions WHERE id = $1")
        .bind(submission)
        .execute(&pool)
        .await
        .unwrap();
    cleanup(&pool, "", &[me.id]).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(selfie.as_deref(), Some("test/original-selfie"));
}
