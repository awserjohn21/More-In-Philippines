use chrono::{Datelike, Utc};
use paywall::services::probono::{has_user_used_probono_this_month, lawyer_has_active_badge};
use sqlx::{postgres::PgPoolOptions, Pool, Postgres, Row};
use std::env;

async fn init_test_db() -> Pool<Postgres> {
    dotenv::dotenv().ok();

    let database_url =
        env::var("DATABASE_URL").expect("DATABASE_URL must be set for end-to-end tests");

    let pool = PgPoolOptions::new()
        .max_connections(1)
        .connect(&database_url)
        .await
        .expect("failed to connect to database");

    // Use a temp table for users so we never touch the real users table.
    // TEMP tables are session-scoped and dropped automatically on disconnect.
    sqlx::query(
        r#"
        CREATE TEMP TABLE IF NOT EXISTS users (
            id SERIAL PRIMARY KEY,
            npub TEXT NOT NULL,
            lightning_contact TEXT,
            consultation_fee_sats INTEGER,
            onchain_address TEXT
        )
        "#,
    )
    .execute(&pool)
    .await
    .expect("failed to create temp users table");

    // Pro bono tables reference the temp users table via FK.
    // We recreate them as TEMP too so FK resolution picks up the temp users.
    sqlx::query(
        r#"
        CREATE TEMP TABLE IF NOT EXISTS pro_bono_codes (
            id SERIAL PRIMARY KEY,
            code TEXT NOT NULL UNIQUE,
            lawyer_id INTEGER NOT NULL,
            description TEXT,
            valid_month INTEGER NOT NULL CHECK (valid_month BETWEEN 1 AND 12),
            valid_year INTEGER NOT NULL CHECK (valid_year >= 2024),
            is_used BOOLEAN DEFAULT FALSE,
            used_by_user_id INTEGER,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            used_at TIMESTAMP
        )
        "#,
    )
    .execute(&pool)
    .await
    .expect("failed to create temp pro_bono_codes table");

    sqlx::query(
        r#"
        CREATE TEMP TABLE IF NOT EXISTS pro_bono_monthly_usage (
            id SERIAL PRIMARY KEY,
            user_id INTEGER NOT NULL,
            lawyer_id INTEGER NOT NULL,
            booking_month INTEGER NOT NULL,
            booking_year INTEGER NOT NULL,
            code_id INTEGER NOT NULL,
            booking_id INTEGER,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            CONSTRAINT unique_user_month UNIQUE (user_id, booking_month, booking_year)
        )
        "#,
    )
    .execute(&pool)
    .await
    .expect("failed to create temp pro_bono_monthly_usage table");

    // account_badges is also shadowed as TEMP so badge-gate tests never touch
    // real badge data — this only mirrors the columns `lawyer_has_active_badge`
    // reads, not the full production schema (no submission_id/badge_version FKs).
    sqlx::query(
        r#"
        CREATE TEMP TABLE IF NOT EXISTS account_badges (
            id SERIAL PRIMARY KEY,
            npub TEXT NOT NULL,
            badge_type TEXT NOT NULL,
            revoked_at TIMESTAMP
        )
        "#,
    )
    .execute(&pool)
    .await
    .expect("failed to create temp account_badges table");

    pool
}

/// Seed an active lawyer badge for `npub`.
async fn insert_mock_badge(pool: &Pool<Postgres>, npub: &str) {
    sqlx::query("INSERT INTO account_badges (npub, badge_type) VALUES ($1, 'lawyer')")
        .bind(npub)
        .execute(pool)
        .await
        .expect("failed to insert mock badge");
}

/// Seed a mock user row into the temp users table and return its id + npub.
async fn insert_mock_user(pool: &Pool<Postgres>, npub: &str) -> (i32, String) {
    let row = sqlx::query("INSERT INTO users (npub) VALUES ($1) RETURNING id, npub")
        .bind(npub)
        .fetch_one(pool)
        .await
        .expect("failed to insert mock user");

    (row.get("id"), row.get("npub"))
}

/// Seed a mock pro_bono_code row and return its id.
async fn insert_mock_code(pool: &Pool<Postgres>, lawyer_id: i32, code: &str) -> i32 {
    let row = sqlx::query(
        r#"
        INSERT INTO pro_bono_codes (code, lawyer_id, description, valid_month, valid_year)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id
        "#,
    )
    .bind(code)
    .bind(lawyer_id)
    .bind("Test pro bono code")
    .bind(1_i32)
    .bind(2025_i32)
    .fetch_one(pool)
    .await
    .expect("failed to insert mock pro bono code");

    row.get("id")
}

// ---------------------------------------------------------------------------

#[tokio::test]
async fn probono_usage_returns_none_when_user_has_no_usage() {
    let pool = init_test_db().await;

    // No rows inserted — user 42 simply doesn't exist in the temp table.
    let result = has_user_used_probono_this_month(&pool, 42)
        .await
        .expect("query failed");

    assert!(
        result.is_none(),
        "expected no usage for user without records"
    );
}

#[tokio::test]
async fn probono_usage_finds_current_month_record() {
    let pool = init_test_db().await;

    let (lawyer_id, lawyer_npub) = insert_mock_user(&pool, "npub_lawyer").await;
    let (user_id, _) = insert_mock_user(&pool, "npub_client").await;

    let unique_code = format!(
        "TESTCODE_{}",
        Utc::now().timestamp_nanos_opt().unwrap_or_default()
    );
    let code_id = insert_mock_code(&pool, lawyer_id, &unique_code).await;

    let now = chrono::Utc::now();
    let current_month = now.month() as i32;
    let current_year = now.year();

    sqlx::query(
        r#"
        INSERT INTO pro_bono_monthly_usage (
            user_id, lawyer_id, booking_month, booking_year, code_id
        ) VALUES ($1, $2, $3, $4, $5)
        "#,
    )
    .bind(user_id)
    .bind(lawyer_id)
    .bind(current_month)
    .bind(current_year)
    .bind(code_id)
    .execute(&pool)
    .await
    .expect("failed to insert pro bono monthly usage");

    let result = has_user_used_probono_this_month(&pool, user_id)
        .await
        .expect("query failed");

    let (found_lawyer_id, found_lawyer_name) =
        result.expect("expected a usage record for current month");

    assert_eq!(found_lawyer_id, lawyer_id);
    assert_eq!(found_lawyer_name, lawyer_npub);
}

// ---------------------------------------------------------------------------
// Badge gate — proves the restriction in issue #288 actually distinguishes
// badged from unbadged lawyers, and that a revoked badge is treated the same
// as never having had one.

#[tokio::test]
async fn lawyer_without_badge_is_not_active() {
    let pool = init_test_db().await;

    let (lawyer_id, _) = insert_mock_user(&pool, "npub_unbadged_lawyer").await;

    let badged = lawyer_has_active_badge(&pool, lawyer_id)
        .await
        .expect("query failed");

    assert!(!badged, "a lawyer with no account_badges row must not pass");
}

#[tokio::test]
async fn lawyer_with_active_badge_is_active() {
    let pool = init_test_db().await;

    let (lawyer_id, lawyer_npub) = insert_mock_user(&pool, "npub_badged_lawyer").await;
    insert_mock_badge(&pool, &lawyer_npub).await;

    let badged = lawyer_has_active_badge(&pool, lawyer_id)
        .await
        .expect("query failed");

    assert!(badged, "a lawyer with an active badge row must pass");
}

#[tokio::test]
async fn lawyer_with_revoked_badge_is_not_active() {
    let pool = init_test_db().await;

    let (lawyer_id, lawyer_npub) = insert_mock_user(&pool, "npub_revoked_lawyer").await;
    insert_mock_badge(&pool, &lawyer_npub).await;

    sqlx::query("UPDATE account_badges SET revoked_at = NOW() WHERE npub = $1")
        .bind(&lawyer_npub)
        .execute(&pool)
        .await
        .expect("failed to revoke mock badge");

    let badged = lawyer_has_active_badge(&pool, lawyer_id)
        .await
        .expect("query failed");

    assert!(!badged, "a revoked badge must not count as active");
}
