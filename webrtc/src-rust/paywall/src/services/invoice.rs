// src/services/invoice.rs
use sqlx::{Pool, Postgres, Row};
use tokio::time::{interval, Duration};

pub async fn cleanup_expired_invoices(db: Pool<Postgres>) {
    let mut interval = interval(Duration::from_secs(30));

    println!("🧹 Cleanup task started - checking every 30 seconds");
    println!("⏱️  Invoices expire after 5 minutes of inactivity\n");

    loop {
        interval.tick().await;

        let result = sqlx::query(
            "DELETE FROM invoices 
             WHERE paid = FALSE 
             AND forwarded_to_lawyer = FALSE
             AND created_at < CURRENT_TIMESTAMP - INTERVAL '5 minutes'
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
    }
}

pub async fn check_expiration(
    db: &Pool<Postgres>,
    invoice_id: i32,
) -> Result<(bool, i64), sqlx::Error> {
    let result = sqlx::query(
        "SELECT 
         CAST(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - created_at))/60 AS DOUBLE PRECISION) as age_minutes,
         CAST(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - created_at)) AS BIGINT) as age_seconds
         FROM invoices 
         WHERE id = $1"
    )
    .bind(invoice_id)
    .fetch_optional(db)
    .await?;

    if let Some(row) = result {
        let age_mins: f64 = row.get("age_minutes");
        let age_secs: i64 = row.get("age_seconds");
        let expired = age_mins >= 5.0;
        let remaining = (5 * 60) - age_secs;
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
