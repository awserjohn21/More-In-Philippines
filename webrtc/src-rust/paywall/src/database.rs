// src/database.rs
use sqlx::{postgres::PgPoolOptions, Pool, Postgres};

#[derive(Clone)]
pub struct Database {
    pub pool: Pool<Postgres>,
}

impl Database {
    pub async fn init(database_url: &str) -> Result<Self, sqlx::Error> {
        let pool = PgPoolOptions::new()
            .max_connections(5)
            .connect(database_url)
            .await?;

        println!("✅ Connected to database");

        Self::create_tables(&pool).await?;

        Ok(Self { pool })
    }

    async fn create_tables(pool: &Pool<Postgres>) -> Result<(), sqlx::Error> {
        Self::create_invoices_table(pool).await?;
        Self::create_probono_codes_table(pool).await?;
        Self::create_probono_monthly_usage_table(pool).await?;
        Self::create_split_payment_sessions_table(pool).await?;
        Ok(())
    }

    async fn create_split_payment_sessions_table(pool: &Pool<Postgres>) -> Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS split_payment_sessions (
                id SERIAL PRIMARY KEY,
                lawyer_id INTEGER NOT NULL,
                attorney_invoice TEXT NOT NULL,
                attorney_payment_hash TEXT,
                attorney_wallet TEXT NOT NULL,
                attorney_fee_sats INTEGER NOT NULL,
                attorney_verify_url TEXT,
                platform_invoice TEXT NOT NULL,
                platform_payment_hash TEXT NOT NULL,
                platform_fee_sats INTEGER NOT NULL,
                attorney_paid BOOLEAN DEFAULT FALSE,
                platform_paid BOOLEAN DEFAULT FALSE,
                platform_paid_at TIMESTAMP,
                meeting_link_released BOOLEAN DEFAULT FALSE,
                attorney_confirmed BOOLEAN DEFAULT FALSE,
                attorney_declined BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                expires_at TIMESTAMP NOT NULL
            )
            "#,
        )
        .execute(pool)
        .await?;

        println!("🗃️  Verified: 'split_payment_sessions' table is ready.");
        Ok(())
    }

    async fn create_invoices_table(pool: &Pool<Postgres>) -> Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS invoices (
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
                forward_error TEXT
            )
            "#,
        )
        .execute(pool)
        .await?;

        println!("🗃️  Verified: 'invoices' table is ready.");
        Ok(())
    }

    async fn create_probono_codes_table(pool: &Pool<Postgres>) -> Result<(), sqlx::Error> {
        // Monthly-only: valid_month and valid_year are required (NOT NULL),
        // expires_at removed since time-limited codes are no longer supported.
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS pro_bono_codes (
                id SERIAL PRIMARY KEY,
                code TEXT NOT NULL UNIQUE,
                lawyer_id INTEGER NOT NULL,
                description TEXT,
                valid_month INTEGER NOT NULL CHECK (valid_month BETWEEN 1 AND 12),
                valid_year INTEGER NOT NULL CHECK (valid_year >= 2024),
                is_used BOOLEAN DEFAULT FALSE,
                used_by_user_id INTEGER,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                used_at TIMESTAMP,
                CONSTRAINT fk_lawyer FOREIGN KEY (lawyer_id) REFERENCES users(id) ON DELETE CASCADE,
                CONSTRAINT fk_used_by_user FOREIGN KEY (used_by_user_id) REFERENCES users(id) ON DELETE SET NULL
            )
            "#
        )
        .execute(pool)
        .await?;

        println!("🗃️  Verified: 'pro_bono_codes' table is ready.");
        Ok(())
    }

    async fn create_probono_monthly_usage_table(pool: &Pool<Postgres>) -> Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS pro_bono_monthly_usage (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL,
                lawyer_id INTEGER NOT NULL,
                booking_month INTEGER NOT NULL,
                booking_year INTEGER NOT NULL,
                code_id INTEGER NOT NULL,
                booking_id INTEGER,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                CONSTRAINT fk_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                CONSTRAINT fk_lawyer_usage FOREIGN KEY (lawyer_id) REFERENCES users(id) ON DELETE CASCADE,
                CONSTRAINT fk_code FOREIGN KEY (code_id) REFERENCES pro_bono_codes(id) ON DELETE CASCADE,
                CONSTRAINT unique_user_month UNIQUE (user_id, booking_month, booking_year)
            )
            "#
        )
        .execute(pool)
        .await?;

        println!("🗃️  Verified: Global monthly pro bono tracking ready.");
        Ok(())
    }
}