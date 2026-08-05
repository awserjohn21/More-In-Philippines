// src/services/invoice.rs
use sqlx::{Pool, Postgres, Row};
use tokio::time::{interval, Duration};

pub async fn cleanup_expired_invoices(db: Pool<Postgres>) {
    let mut interval = interval(Duration::from_secs(30));

    println!("🧹 Cleanup task started - checking every 30 seconds");
    println!("⏱️  Lightning invoices expire after 30 minutes; lawyer on-chain fallback invoices after 24 hours\n");

    loop {
        interval.tick().await;

        // Lightning invoices (LUD-21 direct or the — now removed for new rows —
        // custodial path): unpaid and unforwarded after 30 minutes.
        let result = sqlx::query(
            //New: 30-minute sweep for all lawyer-direct Lightning tiers
            "DELETE FROM invoices
             WHERE paid = FALSE
             AND lawyer_invoice IS NOT NULL
             AND lawyer_invoice ILIKE 'ln%'
             AND created_at < CURRENT_TIMESTAMP - INTERVAL '30 minutes'
             RETURNING id",
        )
        .fetch_all(&db)
        .await;

        match result {
            Ok(deleted_rows) => {
                let count = deleted_rows.len();
                if count > 0 {
                    println!("🗑️  Deleted {} expired invoice(s)", count);
                }
            }
            Err(e) => eprintln!("❌ Cleanup error: {:?}", e),
        }

        // Lawyer on-chain fallback invoices: these are marked forwarded_to_lawyer = TRUE
        // at creation (nothing for the platform to forward), so the query above never
        // catches an abandoned one. Mirror BTCPay's own 24h on-chain checkout expiry here
        // so an unpaid address doesn't linger in the table forever.
        let onchain_result = sqlx::query(
            //Fixed: 24h sweep, now only for genuine on-chain addresses
            "DELETE FROM invoices
             WHERE paid = FALSE
             AND lawyer_invoice IS NOT NULL
             AND lawyer_invoice NOT ILIKE 'ln%'
             AND created_at < CURRENT_TIMESTAMP - INTERVAL '24 hours'
             RETURNING id",
        )
        .fetch_all(&db)
        .await;

        match onchain_result {
            Ok(deleted_rows) => {
                let count = deleted_rows.len();
                if count > 0 {
                    println!(
                        "🗑️  Deleted {} expired lawyer on-chain fallback invoice(s)",
                        count
                    );
                }
            }
            Err(e) => eprintln!("❌ On-chain fallback cleanup error: {:?}", e),
        }
    }
}

/// Lightning invoices expire after 30 minutes (enough time to open a wallet app and
/// scan/paste, and — for the nip57_zap tier — enough time for a custodial zapper's
/// relay-published receipt to propagate); lawyer on-chain fallback invoices (no BOLT11
/// to retry — `lawyer_invoice` is repurposed to hold the on-chain address, and
/// `verify_url` is absent since this isn't the LUD-21 direct path) get a 24h window to
/// match BTCPay's own on-chain checkout expiry (see `create_onchain_invoice`).
pub async fn check_expiration(
    db: &Pool<Postgres>,
    invoice_id: i32,
) -> Result<(bool, i64), sqlx::Error> {
    let result = sqlx::query(
        "SELECT
         CAST(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - created_at))/60 AS DOUBLE PRECISION) as age_minutes,
         CAST(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - created_at)) AS BIGINT) as age_seconds,
         (lawyer_invoice IS NOT NULL AND lawyer_invoice NOT ILIKE 'ln%') as is_onchain_fallback
         FROM invoices
         WHERE id = $1"
    )
    .bind(invoice_id)
    .fetch_optional(db)
    .await?;

    if let Some(row) = result {
        let age_mins: f64 = row.get("age_minutes");
        let age_secs: i64 = row.get("age_seconds");
        let is_onchain_fallback: bool = row.get("is_onchain_fallback");

        let window_minutes: i64 = if is_onchain_fallback { 24 * 60 } else { 30 };
        let expired = age_mins >= window_minutes as f64;
        let remaining = (window_minutes * 60) - age_secs;
        Ok((expired, remaining.max(0)))
    } else {
        Ok((true, 0))
    }
}

pub async fn increment_and_check_drop(
    db: &Pool<Postgres>,
    invoice_id: i32,
    current_attempts: i32,
) -> bool {
    let new_attempts = current_attempts + 1;

    if new_attempts >= 3 {
        let deleted = sqlx::query("DELETE FROM invoices WHERE id = $1")
            .bind(invoice_id)
            .execute(db)
            .await;

        match deleted {
            Ok(result) => {
                if result.rows_affected() > 0 {
                    println!("🗑️ Invoice {} deleted after 3 failed attempts", invoice_id);
                }
            }
            Err(e) => {
                eprintln!("Failed to delete invoice {}: {:?}", invoice_id, e);
            }
        }

        return true;
    }

    sqlx::query("UPDATE invoices SET verification_attempts = $1 WHERE id = $2")
        .bind(new_attempts)
        .bind(invoice_id)
        .execute(db)
        .await
        .ok();

    false
}
