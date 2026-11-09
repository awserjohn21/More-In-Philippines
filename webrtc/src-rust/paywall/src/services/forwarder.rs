// ============================================================
// src/services/forwarder.rs  (BTCPay version)
// ============================================================
// Replaces LDK-based forwarder. Uses BTCPay to forward on-chain.
//
// Not started since XBTPay: clients now pay into the lawyer's own store or address, so the
// platform holds nothing to forward. Kept until no platform-custodial invoices are left
// unforwarded; delete this file then.
#![allow(dead_code)]

use crate::services::btcpay::{
    attempts_exhausted, forward_lightning_to_lawyer, forward_onchain_to_lawyer,
    select_forwardable_lightning_invoices, BtcPayClient,
};
use sqlx::{Pool, Postgres, Row};
use tokio::time::{sleep, Duration};

pub async fn onchain_payment_forwarder(db: Pool<Postgres>) {
    let check_interval = Duration::from_secs(60); // 60s — BTCPay is slower than LDK polling

    println!("🚀 BTCPay On-chain Forwarder started");
    println!("⏱️  Check interval: 60 seconds");
    println!("📊 Forward trigger: paid = TRUE (BTCPay Settled)");

    let btcpay_url = std::env::var("BTCPAY_URL").expect("BTCPAY_URL required for forwarder");
    let btcpay_key =
        std::env::var("BTCPAY_API_KEY").expect("BTCPAY_API_KEY required for forwarder");
    let btcpay_store =
        std::env::var("BTCPAY_STORE_ID").expect("BTCPAY_STORE_ID required for forwarder");

    let btcpay = BtcPayClient::new(btcpay_url, btcpay_key, btcpay_store);
    let mut iteration = 0u64;

    loop {
        sleep(check_interval).await;
        iteration += 1;

        if iteration.is_multiple_of(5) {
            cleanup_expired_payments(&db).await;
        }

        // Find settled payments ready to forward
        let result = sqlx::query(
            r#"
            SELECT id, lawyer_id, lawyer_amount_sats, forward_attempts
            FROM btcpay_onchain_payments
            WHERE paid = TRUE
              AND forwarded = FALSE
              AND lawyer_amount_sats IS NOT NULL
              AND lawyer_amount_sats > 546
              AND COALESCE(forward_attempts, 0) < 5
            ORDER BY created_at ASC
            LIMIT 10
            "#,
        )
        .fetch_all(&db)
        .await;

        match result {
            Ok(payments) if !payments.is_empty() => {
                println!("📋 {} payment(s) ready to forward", payments.len());

                for payment in payments {
                    let payment_id: i32 = payment.get("id");
                    let lawyer_id: i32 = payment.get("lawyer_id");
                    let lawyer_amount: i64 = payment.get("lawyer_amount_sats");
                    let attempts: i32 = payment
                        .get::<Option<i32>, _>("forward_attempts")
                        .unwrap_or(0);

                    match forward_onchain_to_lawyer(
                        &btcpay,
                        &db,
                        payment_id,
                        lawyer_id,
                        lawyer_amount,
                    )
                    .await
                    {
                        Ok(_) => println!("✅ Forwarded payment #{}", payment_id),
                        Err(e) => {
                            eprintln!("❌ Forward failed for #{}: {}", payment_id, e);
                            if attempts + 1 >= 5 {
                                eprintln!(
                                    "🚨 Payment #{} hit max retries — manual intervention required",
                                    payment_id
                                );
                            }
                        }
                    }

                    sleep(Duration::from_secs(2)).await;
                }
            }
            Ok(_) => {} // Nothing to forward
            Err(e) => eprintln!("❌ Forwarder query error: {:?}", e),
        }
    }
}

async fn cleanup_expired_payments(db: &Pool<Postgres>) {
    let result = sqlx::query(
        r#"
        UPDATE btcpay_onchain_payments
        SET forward_error = 'Payment expired without receiving funds'
        WHERE expires_at < CURRENT_TIMESTAMP
          AND paid = FALSE
          AND forward_error IS NULL
        RETURNING id
        "#,
    )
    .fetch_all(db)
    .await;

    if let Ok(rows) = result {
        if !rows.is_empty() {
            println!("🧹 Cleaned up {} expired payment(s)", rows.len());
        }
    }
}

/// Background retry loop for the Lightning forward (platform → lawyer).
///
/// Mirrors `onchain_payment_forwarder`: every 60s it picks paid, not-yet-forwarded
/// invoices under the retry cap and (re)attempts the LNURL forward. The attempt
/// counter is owned by `claim_lightning_forward` (called inside
/// `forward_lightning_to_lawyer`); this loop only records the error text on
/// failure and flags rows that have exhausted their retries.
pub async fn lightning_payment_forwarder(db: Pool<Postgres>) {
    let check_interval = Duration::from_secs(60);

    println!("🚀 BTCPay Lightning Forwarder started");
    println!("⏱️  Check interval: 60 seconds");
    println!("📊 Forward trigger: paid = TRUE AND forwarded_to_lawyer = FALSE");

    let btcpay_url =
        std::env::var("BTCPAY_URL").expect("BTCPAY_URL required for lightning forwarder");
    let btcpay_key =
        std::env::var("BTCPAY_API_KEY").expect("BTCPAY_API_KEY required for lightning forwarder");
    let btcpay_store =
        std::env::var("BTCPAY_STORE_ID").expect("BTCPAY_STORE_ID required for lightning forwarder");

    let btcpay = BtcPayClient::new(btcpay_url, btcpay_key, btcpay_store);
    let http = reqwest::Client::new();

    loop {
        sleep(check_interval).await;

        let invoices = match select_forwardable_lightning_invoices(&db).await {
            Ok(rows) => rows,
            Err(e) => {
                eprintln!("❌ Lightning forwarder query error: {:?}", e);
                continue;
            }
        };

        if invoices.is_empty() {
            continue;
        }

        println!(
            "📋 {} lightning invoice(s) ready to forward",
            invoices.len()
        );

        for (invoice_id, lawyer_wallet, amount_sats, attempts) in invoices {
            match forward_lightning_to_lawyer(
                &btcpay,
                &http,
                &db,
                invoice_id,
                &lawyer_wallet,
                amount_sats,
            )
            .await
            {
                Ok(_) => println!("✅ Lightning forwarded for invoice #{}", invoice_id),
                Err(e) => {
                    eprintln!("❌ Lightning forward failed for #{}: {}", invoice_id, e);
                    // The claim already counted this attempt; record the error text
                    // here so EVERY failure path (pre-pay LNURL errors + pay errors)
                    // is captured uniformly.
                    let _ = sqlx::query("UPDATE invoices SET forward_error = $1 WHERE id = $2")
                        .bind(&e)
                        .bind(invoice_id)
                        .execute(&db)
                        .await;
                    if attempts_exhausted(attempts + 1) {
                        eprintln!(
                            "🚨 Invoice #{} hit max retries — manual intervention required",
                            invoice_id
                        );
                    }
                }
            }

            sleep(Duration::from_secs(2)).await;
        }
    }
}
