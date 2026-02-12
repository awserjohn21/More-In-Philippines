// src/services/forwarder.rs
use tokio::time::{sleep, Duration};
use sqlx::{Pool, Postgres, Row};
use crate::services::ldk_onchain::{LdkOnchainService, forward_to_lawyer};

/// Background task that monitors on-chain payments and forwards them to lawyers
/// Runs every 30 seconds and forwards payments that have 3+ confirmations
pub async fn onchain_payment_forwarder(db: Pool<Postgres>) {
    let check_interval = Duration::from_secs(30);
    
    println!("\n╔════════════════════════════════════════════════════════╗");
    println!("║   🚀 On-chain Payment Forwarder Started                ║");
    println!("╚════════════════════════════════════════════════════════╝");
    println!("⏱️  Check interval: 30 seconds");
    println!("📊 Forward trigger: 3+ confirmations");
    println!("💰 Forwards lawyer_amount_sats to lawyer");
    println!("🏦 Platform keeps platform_fee_sats");
    println!("⚠️  Max retry attempts: 5");
    println!("⏰ Expires after: 24 hours\n");

    // Get LDK base URL from environment
    let ldk_base_url = std::env::var("LDK_NODE_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:3002".to_string());
    
    let ldk_service = LdkOnchainService::new(ldk_base_url);
    
    let mut iteration = 0u64;

    loop {
        sleep(check_interval).await;
        iteration += 1;

        // Cleanup expired payments first (every 10 iterations = 5 minutes)
        if iteration % 10 == 0 {
            cleanup_expired_payments(&db).await;
        }

        if iteration % 720 == 0 {  // Every 6 hours
            archive_old_expired_payments(&db).await;
        }

        // Find payments ready to forward:
        // 1. paid = TRUE (at least 1 confirmation)
        // 2. forwarded = FALSE (not forwarded yet)
        // 3. confirmations >= 3 (enough confirmations)
        // 4. amount_received_sats IS NOT NULL (transaction detected)
        // 5. lawyer_amount_sats IS NOT NULL (fees calculated)
        // 6. expires_at > NOW() (not expired)
        // 7. forward_attempts < 5 (haven't failed too many times)
        let result = sqlx::query(
            r#"
            SELECT 
                id, 
                lawyer_id, 
                amount_received_sats, 
                platform_fee_sats,
                lawyer_amount_sats,
                confirmations,
                address,
                forward_attempts
            FROM ldk_onchain_payments
            WHERE paid = TRUE 
              AND forwarded = FALSE
              AND confirmations >= 3
              AND amount_received_sats IS NOT NULL
              AND lawyer_amount_sats IS NOT NULL
              AND lawyer_amount_sats > 0
              AND expires_at > CURRENT_TIMESTAMP
              AND COALESCE(forward_attempts, 0) < 5
            ORDER BY created_at ASC
            LIMIT 10
            "#
        )
        .fetch_all(&db)
        .await;

        match result {
            Ok(payments) => {
                if payments.is_empty() {
                    // No payments to forward - this is normal
                    continue;
                }

                println!("\n╔════════════════════════════════════════════════════════╗");
                println!("║   📋 Found {} payment(s) ready to forward              ", payments.len());
                println!("╚════════════════════════════════════════════════════════╝\n");

                for payment in payments {
                    let payment_id: i32 = payment.get("id");
                    let lawyer_id: i32 = payment.get("lawyer_id");
                    let amount_received: i64 = payment.get("amount_received_sats");
                    let platform_fee: i64 = payment.get("platform_fee_sats");
                    let lawyer_amount: i64 = payment.get("lawyer_amount_sats");
                    let confirmations: i32 = payment.get("confirmations");
                    let address: String = payment.get("address");
                    let forward_attempts: i32 = payment.get::<Option<i32>, _>("forward_attempts").unwrap_or(0);

                    println!("┌──────────────────────────────────────────────────────┐");
                    println!("│ 🔄 Processing Payment #{}                            ", payment_id);
                    println!("├──────────────────────────────────────────────────────┤");
                    println!("│ 👨‍⚖️  Lawyer ID: {}                                    ", lawyer_id);
                    println!("│ 📥 Received: {} sats                        ", amount_received);
                    println!("│ 💼 Lawyer gets: {} sats                     ", lawyer_amount);
                    println!("│ 🏦 Platform fee: {} sats                    ", platform_fee);
                    println!("│ ✅ Confirmations: {}                                  ", confirmations);
                    println!("│ 🔁 Attempts: {}/5                                     ", forward_attempts);
                    println!("│ 📍 Address: {}...                            ", &address[..address.len().min(20)]);
                    println!("└──────────────────────────────────────────────────────┘");

                    println!("📤 Forwarding {} sats to lawyer #{}...", lawyer_amount, lawyer_id);

                    match forward_to_lawyer(
                        &ldk_service,
                        &db,
                        payment_id,
                        lawyer_id,
                        lawyer_amount,
                    ).await {
                        Ok(_) => {
                            println!("✅ Successfully forwarded payment #{}", payment_id);
                            println!("   └─ Lawyer receives: {} sats", lawyer_amount);
                            println!("   └─ Platform keeps: {} sats", platform_fee);
                            println!("   └─ Total received: {} sats\n", amount_received);
                        }
                        Err(e) => {
                            eprintln!("❌ Failed to forward payment #{}: {}", payment_id, e);
                            eprintln!("   └─ Error: {}", e);
                            eprintln!("   └─ Attempt: {}/5\n", forward_attempts + 1);
                            
                            // Error is already recorded by forward_to_lawyer function
                            // Check if we've hit max attempts
                            if forward_attempts + 1 >= 5 {
                                eprintln!("⚠️  Payment #{} has failed 5 times. Manual intervention required.", payment_id);
                                
                                // Send notification (implement your notification system)
                                send_forward_failure_alert(payment_id, lawyer_id, &e).await;
                            }
                        }
                    }

                    // Small delay between forwards to avoid overwhelming the system
                    sleep(Duration::from_secs(2)).await;
                }
            }
            Err(e) => {
                eprintln!("❌ Error fetching payments to forward: {:?}", e);
            }
        }
    }
}

/// Cleanup expired payments that were never paid
async fn cleanup_expired_payments(db: &Pool<Postgres>) {
    let result = sqlx::query(
        r#"
        UPDATE ldk_onchain_payments
        SET forward_error = 'Payment expired without receiving funds'
        WHERE expires_at < CURRENT_TIMESTAMP
          AND paid = FALSE
          AND forward_error IS NULL
        RETURNING id
        "#
    )
    .fetch_all(db)
    .await;

    match result {
        Ok(expired) => {
            if !expired.is_empty() {
                println!("🧹 Cleaned up {} expired payment(s)", expired.len());
            }
        }
        Err(e) => {
            eprintln!("❌ Error cleaning up expired payments: {:?}", e);
        }
    }
}

/// Archive very old expired payments (90+ days)
async fn archive_old_expired_payments(db: &Pool<Postgres>) {
    let result = sqlx::query(
        r#"
        DELETE FROM ldk_onchain_payments
        WHERE expires_at < CURRENT_TIMESTAMP - INTERVAL '90 days'
          AND paid = FALSE
          AND amount_received_sats IS NULL
        RETURNING id
        "#
    )
    .fetch_all(db)
    .await;

    match result {
        Ok(deleted) => {
            if !deleted.is_empty() {
                println!("🗑️  Archived {} old expired payment(s)", deleted.len());
            }
        }
        Err(e) => {
            eprintln!("❌ Error archiving old payments: {:?}", e);
        }
    }
}

/// Send alert for forward failures (implement based on your notification system)
async fn send_forward_failure_alert(payment_id: i32, lawyer_id: i32, error: &str) {
    // TODO: Implement your notification system here
    // Examples:
    // - Send email to admin
    // - Post to Slack channel
    // - Create support ticket
    // - Log to monitoring system
    
    eprintln!("🚨 ALERT: Payment #{} to lawyer #{} failed permanently!", payment_id, lawyer_id);
    eprintln!("   Error: {}", error);
    eprintln!("   Action required: Manual review and retry");
}

/// Optional: Reconciliation task to detect discrepancies
/// Run this less frequently (e.g., every hour)
pub async fn payment_reconciliation_task(db: Pool<Postgres>) {
    let check_interval = Duration::from_secs(3600); // 1 hour
    
    println!("\n╔════════════════════════════════════════════════════════╗");
    println!("║   🔍 Payment Reconciliation Task Started               ║");
    println!("╚════════════════════════════════════════════════════════╝");
    println!("⏱️  Check interval: 1 hour\n");

    loop {
        sleep(check_interval).await;

        // Find payments that are paid but amounts don't match
        let result = sqlx::query(
            r#"
            SELECT 
                id, 
                amount_received_sats, 
                platform_fee_sats, 
                lawyer_amount_sats
            FROM ldk_onchain_payments
            WHERE paid = TRUE
              AND amount_received_sats IS NOT NULL
              AND platform_fee_sats IS NOT NULL
              AND lawyer_amount_sats IS NOT NULL
              AND amount_received_sats != (platform_fee_sats + lawyer_amount_sats)
            "#
        )
        .fetch_all(&db)
        .await;

        match result {
            Ok(discrepancies) => {
                if !discrepancies.is_empty() {
                    println!("⚠️  Found {} payment(s) with amount discrepancies:", discrepancies.len());
                    for row in discrepancies {
                        let id: i32 = row.get("id");
                        let received: i64 = row.get("amount_received_sats");
                        let platform: i64 = row.get("platform_fee_sats");
                        let lawyer: i64 = row.get("lawyer_amount_sats");
                        
                        println!("   Payment #{}: received={}, platform={}, lawyer={}, sum={}", 
                            id, received, platform, lawyer, platform + lawyer);
                    }
                }
            }
            Err(e) => {
                eprintln!("❌ Error during reconciliation: {:?}", e);
            }
        }
    }
}