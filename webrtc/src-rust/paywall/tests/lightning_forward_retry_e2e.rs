use paywall::services::btcpay::{
    attempts_exhausted, claim_lightning_forward, select_forwardable_lightning_invoices,
    MAX_FORWARD_ATTEMPTS,
};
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

    // TEMP table mirrors the real invoices schema (including the two Lightning-
    // forward retry columns). Session-scoped, auto-dropped on disconnect, and
    // never touches production data — same pattern as btcpay_db_e2e.rs.
    sqlx::query(
        r#"
        CREATE TEMP TABLE IF NOT EXISTS invoices (
            id SERIAL PRIMARY KEY,
            lawyer_id INTEGER NOT NULL,
            lawyer_wallet TEXT NOT NULL,
            platform_wallet TEXT NOT NULL,
            user_invoice TEXT NOT NULL,
            user_payment_hash TEXT NOT NULL,
            consultation_fee_sats INTEGER NOT NULL,
            platform_fee_sats INTEGER NOT NULL,
            amount_forwarded_to_lawyer_sats INTEGER NOT NULL,
            total_amount_sats INTEGER NOT NULL,
            paid BOOLEAN DEFAULT FALSE,
            forwarded_to_lawyer BOOLEAN DEFAULT FALSE,
            lawyer_invoice TEXT,
            lawyer_payment_hash TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            paid_at TIMESTAMP,
            forwarded_at TIMESTAMP,
            verification_attempts INTEGER DEFAULT 0,
            forward_error TEXT,
            forward_attempts INTEGER DEFAULT 0,
            last_forward_attempt TIMESTAMP
        )
        "#,
    )
    .execute(&pool)
    .await
    .expect("failed to create temp invoices table");

    pool
}

/// Insert a test invoice and return its id. `amount` is used for both the
/// consultation fee and the amount forwarded to the lawyer.
async fn insert_invoice(
    pool: &Pool<Postgres>,
    wallet: &str,
    amount: i32,
    paid: bool,
    forwarded: bool,
    attempts: i32,
) -> i32 {
    let row = sqlx::query(
        r#"
        INSERT INTO invoices (
            lawyer_id, lawyer_wallet, platform_wallet,
            user_invoice, user_payment_hash,
            consultation_fee_sats, platform_fee_sats,
            amount_forwarded_to_lawyer_sats, total_amount_sats,
            paid, forwarded_to_lawyer, forward_attempts
        )
        VALUES (1, $1, 'platform_wallet', 'dummy_invoice', 'dummy_hash',
                $2, 100, $2, $3, $4, $5, $6)
        RETURNING id
        "#,
    )
    .bind(wallet)
    .bind(amount)
    .bind(amount + 100)
    .bind(paid)
    .bind(forwarded)
    .bind(attempts)
    .fetch_one(pool)
    .await
    .expect("failed to insert test invoice");

    row.get::<i32, _>("id")
}

async fn get_attempts(pool: &Pool<Postgres>, id: i32) -> i32 {
    sqlx::query("SELECT forward_attempts FROM invoices WHERE id = $1")
        .bind(id)
        .fetch_one(pool)
        .await
        .expect("select attempts failed")
        .get::<i32, _>("forward_attempts")
}

// ---------------------------------------------------------------------------

/// Pure, DB-free unit test of the retry cap. Runs from the terminal with plain
/// `cargo test --test lightning_forward_retry_e2e` (no DATABASE_URL, no Postgres).
#[test]
fn attempts_exhausted_at_cap() {
    assert_eq!(MAX_FORWARD_ATTEMPTS, 5); // locks the cap value
    assert!(!attempts_exhausted(0));
    assert!(!attempts_exhausted(MAX_FORWARD_ATTEMPTS - 1)); // 4 → still retryable
    assert!(attempts_exhausted(MAX_FORWARD_ATTEMPTS)); // 5 → exhausted
    assert!(attempts_exhausted(MAX_FORWARD_ATTEMPTS + 1));
}

// --- DB-backed tests below: require DATABASE_URL / Postgres, run with `-- --ignored` ---

/// Claiming a paid, unforwarded invoice increments the attempt counter, stamps
/// last_forward_attempt, and clears any stale error — on every call.
#[tokio::test]
#[ignore = "requires DATABASE_URL / Postgres"]
async fn claim_increments_attempts() {
    let pool = init_test_db().await;
    let id = insert_invoice(&pool, "lawyer@wallet.com", 1000, true, false, 0).await;

    assert!(
        claim_lightning_forward(&pool, id)
            .await
            .expect("claim failed"),
        "first claim of an unforwarded invoice should succeed"
    );

    let row = sqlx::query(
        "SELECT forward_attempts, forward_error, last_forward_attempt FROM invoices WHERE id = $1",
    )
    .bind(id)
    .fetch_one(&pool)
    .await
    .expect("select after claim failed");

    assert_eq!(row.get::<i32, _>("forward_attempts"), 1);
    assert!(
        row.get::<Option<String>, _>("forward_error").is_none(),
        "forward_error should be cleared by the claim"
    );
    assert!(
        row.get::<Option<chrono::NaiveDateTime>, _>("last_forward_attempt")
            .is_some(),
        "last_forward_attempt should be stamped"
    );

    // A second attempt increments again.
    assert!(claim_lightning_forward(&pool, id)
        .await
        .expect("claim 2 failed"));
    assert_eq!(get_attempts(&pool, id).await, 2);
}

/// Once an invoice is forwarded, the claim must fail (no row) — this is the
/// guard that prevents a double-pay.
#[tokio::test]
#[ignore = "requires DATABASE_URL / Postgres"]
async fn claim_blocked_after_forwarded() {
    let pool = init_test_db().await;
    let id = insert_invoice(&pool, "lawyer@wallet.com", 1000, true, true, 0).await;

    assert!(
        !claim_lightning_forward(&pool, id)
            .await
            .expect("claim failed"),
        "claiming an already-forwarded invoice must return false"
    );
    assert_eq!(
        get_attempts(&pool, id).await,
        0,
        "a blocked claim must not increment attempts"
    );
}

/// The forwarder's selection returns only paid, unforwarded invoices under the
/// retry cap.
#[tokio::test]
#[ignore = "requires DATABASE_URL / Postgres"]
async fn forwarder_selects_only_eligible() {
    let pool = init_test_db().await;

    let eligible = insert_invoice(&pool, "eligible@wallet.com", 1000, true, false, 0).await;
    let _already_forwarded = insert_invoice(&pool, "done@wallet.com", 1000, true, true, 0).await;
    let _unpaid = insert_invoice(&pool, "unpaid@wallet.com", 1000, false, false, 0).await;
    let _capped = insert_invoice(&pool, "capped@wallet.com", 1000, true, false, 5).await;

    let rows = select_forwardable_lightning_invoices(&pool)
        .await
        .expect("select failed");

    assert_eq!(
        rows.len(),
        1,
        "only the eligible invoice should be selected"
    );
    let (id, wallet, amount, attempts) = &rows[0];
    assert_eq!(*id, eligible);
    assert_eq!(wallet, "eligible@wallet.com");
    assert_eq!(*amount, 1000);
    assert_eq!(*attempts, 0);
}

/// After the retry cap is reached, the invoice is no longer selected — retries stop.
#[tokio::test]
#[ignore = "requires DATABASE_URL / Postgres"]
async fn attempts_cap_reached() {
    let pool = init_test_db().await;
    let id = insert_invoice(&pool, "lawyer@wallet.com", 1000, true, false, 0).await;

    for _ in 0..5 {
        assert!(claim_lightning_forward(&pool, id)
            .await
            .expect("claim failed"));
    }
    assert_eq!(get_attempts(&pool, id).await, 5);

    let rows = select_forwardable_lightning_invoices(&pool)
        .await
        .expect("select failed");
    assert!(
        !rows.iter().any(|(rid, _, _, _)| *rid == id),
        "an invoice at the retry cap must not be selected"
    );
}
