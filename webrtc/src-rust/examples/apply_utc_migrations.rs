// Throwaway helper: applies the idempotent UTC-timestamp migrations (003-006)
// to the DB in DATABASE_URL. Safe to re-run; each migration self-guards on
// data_type = 'timestamp without time zone'. Delete after use.
use sqlx::postgres::PgPoolOptions;
use std::fs;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let db_url = std::env::var("DATABASE_URL").expect("DATABASE_URL must be set");
    let pool = PgPoolOptions::new().connect(&db_url).await?;

    let files = [
        "../../db/migrations/003_utc_timestamps.sql",
        "../../db/migrations/004_payment_utc_timestamps.sql",
        "../../db/migrations/005_probono_utc_timestamps.sql",
        "../../db/migrations/006_screening_utc_timestamps.sql",
    ];

    for path in files {
        let sql = fs::read_to_string(path)?;
        println!("=== applying {path} ===");
        // Each file contains one or more DO $$ ... $$; blocks; execute as a batch.
        sqlx::raw_sql(&sql).execute(&pool).await?;
        println!("    ok");
    }

    // Report resulting column types for the affected tables.
    let rows: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT table_name::text, column_name::text, data_type::text
         FROM information_schema.columns
         WHERE table_schema='public'
           AND column_name IN ('start_time','end_time','created_at','updated_at','expires_at','paid_at','forwarded_at','used_at','last_forward_attempt')
           AND table_name IN ('lawyer_time_slots','invoices','btcpay_onchain_payments','pro_bono_codes','pro_bono_monthly_usage','screening_submissions','affidavit_screening_submissions','approval')
         ORDER BY table_name, column_name",
    )
    .fetch_all(&pool)
    .await?;

    println!("\n=== resulting column types ===");
    for (t, c, d) in rows {
        println!("{t}.{c}: {d}");
    }

    Ok(())
}
