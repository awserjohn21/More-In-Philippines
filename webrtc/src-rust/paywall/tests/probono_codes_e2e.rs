//! Gain's code list must say which codes are held for a client. It listed a reserved code as
//! available, so approving a request failed with "generate a code" while Gain showed one.

use paywall::handlers::probono::LAWYER_CODES_SQL;
use sqlx::{postgres::PgPoolOptions, Row};
use std::env;

#[tokio::test]
async fn a_reserved_code_carries_its_clients_npub() {
    dotenv::dotenv().ok();
    let url = env::var("DATABASE_URL").expect("DATABASE_URL must be set for end-to-end tests");
    // One connection, so the TEMP tables below shadow the real ones for every query.
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .connect(&url)
        .await
        .unwrap();

    for sql in [
        "CREATE TEMP TABLE users (id SERIAL PRIMARY KEY, npub TEXT NOT NULL)",
        "CREATE TEMP TABLE pro_bono_codes (
            id SERIAL PRIMARY KEY, code TEXT, lawyer_id INTEGER NOT NULL, description TEXT,
            valid_month INTEGER, valid_year INTEGER, is_used BOOLEAN DEFAULT FALSE,
            used_by_user_id INTEGER, created_at TIMESTAMPTZ DEFAULT NOW(), used_at TIMESTAMPTZ,
            code_kind TEXT DEFAULT 'monthly', reserved_client_id INTEGER,
            screening_submission_id INTEGER, code_issued_at_unix BIGINT, code_nonce TEXT,
            counts_toward_limit BOOLEAN DEFAULT TRUE)",
        "INSERT INTO users (id, npub) VALUES (1, 'npub1lawyer'), (2, 'npub1client')",
        "INSERT INTO pro_bono_codes (code, lawyer_id, valid_month, valid_year, reserved_client_id)
            VALUES ('FREE', 1, 11, 2026, NULL), ('HELD', 1, 11, 2026, 2)",
    ] {
        sqlx::query(sql).execute(&pool).await.unwrap();
    }

    let rows = sqlx::query(LAWYER_CODES_SQL)
        .bind(1)
        .fetch_all(&pool)
        .await
        .unwrap();
    let npub_of = |code: &str| -> Option<String> {
        rows.iter()
            .find(|r| r.get::<Option<String>, _>("code").as_deref() == Some(code))
            .expect("code listed")
            .get("reserved_client_npub")
    };
    assert_eq!(rows.len(), 2);
    assert_eq!(npub_of("FREE"), None);
    assert_eq!(npub_of("HELD").as_deref(), Some("npub1client"));
}
