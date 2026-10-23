//! Tests for what the lawyer cards on the Lawyers page and in the phone app show: a name, where
//! the lawyer is (a geohash, for "nearest") and the years in practice. A lawyer who never filled these in must still be listed, or
//! clients see an empty list.
//!
//! They need a Postgres with the schema loaded:
//! `DATABASE_URL=... cargo test --bins lawyers_list_ -- --ignored`

use actix_web::{test, web, App};
use chrono::Datelike;
use nostr::{Keys, ToBech32};
use sqlx::{Connection, PgPool};

use crate::components::api::profile_practice_details::{put_practice_details, PracticeDetailsBody};
use crate::components::authentication::global_auth::get_or_create_user;
use crate::components::database::database_query::get_lawyers;
use crate::components::structs::auth::Claims;

struct ApprovedLawyer {
    pool: PgPool,
    npub: String,
    id: i32,
}

impl ApprovedLawyer {
    async fn new(geohash: Option<&str>, practicing_since: Option<i16>, name: Option<&str>) -> Self {
        let url = std::env::var("DATABASE_URL").expect("DATABASE_URL for the ignored DB tests");
        let pool = PgPool::connect(&url).await.unwrap();
        let npub = Keys::generate().public_key().to_bech32().unwrap();
        let id = get_or_create_user(&pool, &npub).await.unwrap().id;
        sqlx::query("UPDATE users SET role = 'lawyer' WHERE id = $1")
            .bind(id)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO lawyer_profiles (user_id, geohash, practicing_since, nostr_display_name) \
             VALUES ($1, $2, $3, $4) \
             ON CONFLICT (user_id) DO UPDATE SET geohash = $2, practicing_since = $3, nostr_display_name = $4",
        )
        .bind(id)
        .bind(geohash)
        .bind(practicing_since)
        .bind(name)
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO lawyer_approval_requests (user_id, approval_status) VALUES ($1, 'approved') \
             ON CONFLICT (user_id) DO UPDATE SET approval_status = 'approved'",
        )
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
        Self { pool, npub, id }
    }
}

impl Drop for ApprovedLawyer {
    // Own runtime and connection: the pool belongs to the test's runtime, which is shutting down.
    fn drop(&mut self) {
        let id = self.id;
        let _ = std::thread::spawn(move || {
            tokio::runtime::Runtime::new().unwrap().block_on(async {
                let url = std::env::var("DATABASE_URL").unwrap();
                let mut conn = sqlx::PgConnection::connect(&url).await.unwrap();
                sqlx::query("DELETE FROM users WHERE id = $1")
                    .bind(id)
                    .execute(&mut conn)
                    .await
                    .unwrap();
            });
        })
        .join();
        let _ = &self.pool;
    }
}

async fn list(pool: &PgPool, query: &str) -> Vec<serde_json::Value> {
    let app = test::init_service(
        App::new()
            .app_data(web::Data::new(pool.clone()))
            .route("/db_api/lawyers", web::get().to(get_lawyers)),
    )
    .await;
    let req = test::TestRequest::get()
        .uri(&format!("/db_api/lawyers{query}"))
        .to_request();
    test::call_and_read_body_json(&app, req).await
}

fn entry<'a>(rows: &'a [serde_json::Value], npub: &str) -> &'a serde_json::Value {
    rows.iter()
        .find(|r| r["npub"] == npub)
        .expect("the approved lawyer is listed")
}

#[actix_web::test]
#[ignore]
async fn lawyers_list_includes_profile_fields_when_present() {
    let year = i16::try_from(chrono::Utc::now().year()).unwrap();
    let lawyer = ApprovedLawyer::new(Some("wdw4dg"), Some(year - 12), Some("Atty. Reyes")).await;

    let rows = list(&lawyer.pool, "").await;
    let row = entry(&rows, &lawyer.npub);

    assert_eq!(row["nostr_display_name"], "Atty. Reyes");
    assert!(row.get("display_name").is_none());
    assert_eq!(row["geohash"], "wdw4dg");
    assert!(row.get("city").is_none());
    assert_eq!(row["years_of_practice"], 12);
}

#[actix_web::test]
#[ignore]
async fn lawyers_list_profile_fields_null_when_absent() {
    let lawyer = ApprovedLawyer::new(None, None, None).await;

    let rows = list(&lawyer.pool, "").await;
    let row = entry(&rows, &lawyer.npub);

    assert!(row["nostr_display_name"].is_null());
    assert!(row["geohash"].is_null());
    assert!(row["years_of_practice"].is_null());
    assert_eq!(row["id"], lawyer.id);
    assert!(row["specialization"].is_array());
    assert!(row["has_badge"].is_boolean());

    // A practice-area filter nobody matches still excludes this lawyer, as before.
    let filtered = list(&lawyer.pool, "?specialization=No%20Such%20Area").await;
    assert!(filtered.iter().all(|r| r["npub"] != lawyer.npub));
}

async fn save_details(
    lawyer: &ApprovedLawyer,
    geohash: Option<Option<&str>>,
    year: Option<Option<i32>>,
) {
    let claims = Claims {
        sub: lawyer.npub.clone(),
        user_id: lawyer.id,
        role: "lawyer".into(),
        token_type: "access".into(),
        jti: None,
        approval_status: "approved".into(),
        exp: usize::MAX,
    };
    put_practice_details(
        claims,
        web::Data::new(lawyer.pool.clone()),
        web::Json(PracticeDetailsBody {
            geohash: geohash.map(|g| g.map(String::from)),
            practicing_since: year,
        }),
    )
    .await
    .unwrap();
}

async fn stored(lawyer: &ApprovedLawyer) -> serde_json::Value {
    let rows = list(&lawyer.pool, "").await;
    entry(&rows, &lawyer.npub).clone()
}

#[actix_web::test]
#[ignore]
async fn saving_stores_the_year_and_geohash() {
    let lawyer = ApprovedLawyer::new(None, None, None).await;

    save_details(&lawyer, Some(Some(" WDW4DG ")), Some(Some(2016))).await;

    let row = stored(&lawyer).await;
    assert_eq!(row["geohash"], "wdw4dg");
    assert_eq!(row["years_of_practice"], chrono::Utc::now().year() - 2016);
}

#[actix_web::test]
#[ignore]
async fn a_missing_field_keeps_the_stored_value_and_null_or_blank_clears_it() {
    let lawyer = ApprovedLawyer::new(Some("wdw4dg"), Some(2016), None).await;
    let years = chrono::Utc::now().year() - 2016;

    // Neither sent (nothing to change): both survive.
    save_details(&lawyer, None, None).await;
    let row = stored(&lawyer).await;
    assert_eq!(row["geohash"], "wdw4dg");
    assert_eq!(row["years_of_practice"], years);

    // Year null clears the year only.
    save_details(&lawyer, None, Some(None)).await;
    let row = stored(&lawyer).await;
    assert_eq!(row["geohash"], "wdw4dg");
    assert!(row["years_of_practice"].is_null());

    // Geohash null clears the geohash only.
    save_details(&lawyer, Some(None), None).await;
    assert!(stored(&lawyer).await["geohash"].is_null());

    // A blank geohash clears too.
    save_details(&lawyer, Some(Some("wdw4dg")), Some(Some(2016))).await;
    save_details(&lawyer, Some(Some("  ")), None).await;
    let row = stored(&lawyer).await;
    assert!(row["geohash"].is_null());
    assert_eq!(row["years_of_practice"], years);
}

#[actix_web::test]
#[ignore]
async fn lawyers_list_shows_verified_name_without_a_token() {
    let lawyer = ApprovedLawyer::new(None, None, Some("Atty. Reyes")).await;
    sqlx::query(
        "UPDATE lawyer_profiles SET verified_name = 'Maria Santos Reyes' WHERE user_id = $1",
    )
    .bind(lawyer.id)
    .execute(&lawyer.pool)
    .await
    .unwrap();

    let row = stored(&lawyer).await;

    assert_eq!(row["verified_name"], "Maria Santos Reyes");
    assert_eq!(row["nostr_display_name"], "Atty. Reyes");
}
