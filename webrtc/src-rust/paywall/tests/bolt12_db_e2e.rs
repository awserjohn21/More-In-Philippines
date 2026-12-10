use actix_web::http::StatusCode;
use paywall::handlers::bolt12::apply_bolt12_receipt;
use paywall::services::btcpay::get_btcpay_onchain_payment;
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

    sqlx::query(
        r#"
        CREATE TEMP TABLE IF NOT EXISTS users (
            id SERIAL PRIMARY KEY,
            npub TEXT NOT NULL
        )
        "#,
    )
    .execute(&pool)
    .await
    .expect("failed to create temp users table");

    sqlx::query(
        r#"
        CREATE TEMP TABLE IF NOT EXISTS notifications (
            id SERIAL PRIMARY KEY,
            recipient_user_id INTEGER NOT NULL,
            notif_type TEXT NOT NULL,
            title TEXT NOT NULL,
            body TEXT,
            reference_id BIGINT,
            created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (recipient_user_id, notif_type, reference_id)
        )
        "#,
    )
    .execute(&pool)
    .await
    .expect("failed to create temp notifications table");

    sqlx::query(
        r#"
        CREATE TEMP TABLE IF NOT EXISTS btcpay_onchain_payments (
            id SERIAL PRIMARY KEY,
            lawyer_id INTEGER NOT NULL,
            client_id BIGINT,
            btcpay_invoice_id TEXT,
            address TEXT NOT NULL DEFAULT '',
            txid TEXT,
            amount_received_sats BIGINT,
            platform_fee_sats BIGINT,
            lawyer_amount_sats BIGINT,
            paid BOOLEAN DEFAULT FALSE,
            forwarded BOOLEAN DEFAULT TRUE,
            forward_txid TEXT,
            forward_error TEXT,
            forward_attempts INTEGER DEFAULT 0,
            last_forward_attempt TIMESTAMPTZ,
            created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
            paid_at TIMESTAMPTZ,
            forwarded_at TIMESTAMPTZ,
            expires_at TIMESTAMPTZ NOT NULL,
            watch_status TEXT,
            expected_amount_sats BIGINT,
            paid_via TEXT,
            bolt12_invoice TEXT,
            payment_hash TEXT,
            receipt_preimage TEXT,
            slot_id BIGINT,
            bridge_hold_invoice TEXT,
            bridge_incoming_msat BIGINT,
            bridge_outgoing_msat BIGINT,
            bridge_spread NUMERIC(6,5),
            bridge_cltv_delta INTEGER,
            bridge_status TEXT,
            settled_at TIMESTAMPTZ
        )
        "#,
    )
    .execute(&pool)
    .await
    .expect("failed to create temp btcpay_onchain_payments table");

    pool
}

// Known SHA256 vector: sha256(32 zero bytes)
const ZERO_PREIMAGE: &str = "0000000000000000000000000000000000000000000000000000000000000000";
const ZERO_HASH: &str = "66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925";
const WRONG_PREIMAGE: &str = "1111111111111111111111111111111111111111111111111111111111111111";

async fn seed_bolt12_row(pool: &Pool<Postgres>, lawyer_id: i32, client_id: i64) -> i32 {
    sqlx::query("INSERT INTO users (id, npub) VALUES ($1, $2) ON CONFLICT DO NOTHING")
        .bind(lawyer_id)
        .bind(format!("npub1lawyer{lawyer_id}"))
        .execute(pool)
        .await
        .expect("seed lawyer user");

    let expires_at = chrono::Utc::now() + chrono::Duration::hours(1);
    let row = sqlx::query(
        r#"
        INSERT INTO btcpay_onchain_payments
        (lawyer_id, client_id, btcpay_invoice_id, address, expected_amount_sats,
         bolt12_invoice, payment_hash, paid, forwarded, expires_at)
        VALUES ($1, $2, NULL, '', 50000, 'lni1testinvoice', $3, FALSE, TRUE, $4)
        RETURNING id
        "#,
    )
    .bind(lawyer_id)
    .bind(client_id)
    .bind(ZERO_HASH)
    .bind(expires_at)
    .fetch_one(pool)
    .await
    .expect("seed bolt12 payment");
    row.get("id")
}

#[tokio::test]
async fn submit_receipt_marks_paid_once() {
    let pool = init_test_db().await;
    let payment_id = seed_bolt12_row(&pool, 10, 20).await;

    let (status, body) = apply_bolt12_receipt(
        &pool,
        20,
        "npub1client20",
        payment_id,
        &format!("  0x{} \n", ZERO_PREIMAGE.to_uppercase()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["paid"], true);
    assert_eq!(body["payment_hash"], ZERO_HASH);
    assert_eq!(body["amount_sats"], 50_000);

    let row = get_btcpay_onchain_payment(&pool, payment_id)
        .await
        .expect("read row")
        .expect("row exists");
    assert!(row.paid);
    assert_eq!(row.txid.as_deref(), Some(ZERO_HASH));
    assert_eq!(row.receipt_preimage.as_deref(), Some(ZERO_PREIMAGE));
    let paid_via: Option<String> =
        sqlx::query_scalar("SELECT paid_via FROM btcpay_onchain_payments WHERE id = $1")
            .bind(payment_id)
            .fetch_one(&pool)
            .await
            .expect("read paid_via");
    assert_eq!(paid_via.as_deref(), Some("lightning"));

    let notif_count_after_first: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM notifications WHERE reference_id = $1")
            .bind(payment_id as i64)
            .fetch_one(&pool)
            .await
            .expect("count notifications");
    assert_eq!(notif_count_after_first, 2);

    // Second submission is idempotent: still 200, no duplicate notifications.
    let (status2, body2) =
        apply_bolt12_receipt(&pool, 20, "npub1client20", payment_id, ZERO_PREIMAGE).await;
    assert_eq!(status2, StatusCode::OK);
    assert_eq!(body2["paid"], true);

    let notif_count_after_second: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM notifications WHERE reference_id = $1")
            .bind(payment_id as i64)
            .fetch_one(&pool)
            .await
            .expect("count notifications again");
    assert_eq!(notif_count_after_second, 2);
}

#[tokio::test]
async fn submit_receipt_wrong_preimage_leaves_unpaid() {
    let pool = init_test_db().await;
    let payment_id = seed_bolt12_row(&pool, 11, 21).await;

    let (status, body) =
        apply_bolt12_receipt(&pool, 21, "npub1client21", payment_id, WRONG_PREIMAGE).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "BOLT12_RECEIPT_MISMATCH");

    let row = get_btcpay_onchain_payment(&pool, payment_id)
        .await
        .expect("read row")
        .expect("row exists");
    assert!(!row.paid);
    assert!(row.txid.is_none());
    assert!(row.receipt_preimage.is_none());
}

#[tokio::test]
async fn submit_receipt_other_client_forbidden() {
    let pool = init_test_db().await;
    let payment_id = seed_bolt12_row(&pool, 12, 22).await;

    let (status, body) =
        apply_bolt12_receipt(&pool, 999, "npub1intruder", payment_id, ZERO_PREIMAGE).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["code"], "NOT_OWNER");

    let row = get_btcpay_onchain_payment(&pool, payment_id)
        .await
        .expect("read row")
        .expect("row exists");
    assert!(!row.paid);
    assert!(row.txid.is_none());
}

#[tokio::test]
async fn bolt12_row_unseen_until_receipt() {
    let pool = init_test_db().await;
    let payment_id = seed_bolt12_row(&pool, 13, 23).await;

    // Before receipt: unwatched_payment_seen(paid, txid) inputs are (false, None).
    let before = get_btcpay_onchain_payment(&pool, payment_id)
        .await
        .expect("read before")
        .expect("row exists");
    assert!(!before.paid);
    assert!(before.txid.is_none());

    let (status, _) =
        apply_bolt12_receipt(&pool, 23, "npub1client23", payment_id, ZERO_PREIMAGE).await;
    assert_eq!(status, StatusCode::OK);

    // After receipt: unwatched_payment_seen(paid, txid) inputs are (true, Some(hash)).
    let after = get_btcpay_onchain_payment(&pool, payment_id)
        .await
        .expect("read after")
        .expect("row exists");
    assert!(after.paid);
    assert_eq!(after.txid.as_deref(), Some(ZERO_HASH));
}
