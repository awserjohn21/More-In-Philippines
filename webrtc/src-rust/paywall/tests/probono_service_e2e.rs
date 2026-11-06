use paywall::services::probono::lawyer_has_active_badge;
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
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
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
