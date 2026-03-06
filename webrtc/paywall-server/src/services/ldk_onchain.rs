// src/services/ldk_onchain.rs
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{Pool, Postgres, Row};
use std::time::Duration;

#[derive(Deserialize, Debug)]
struct LdkAddressResponse {
    address: String,
}

#[derive(Deserialize, Debug)]
struct LdkSendResponse {
    txid: String,
}

#[derive(Deserialize, Debug)]
pub struct LdkTransaction {
    #[serde(rename = "type")]
    pub tx_type: Option<String>,
    pub direction: String,
    pub amount_sats: i64,
    pub confirmations: Option<i64>,
    pub status: String,
    pub address: Option<String>,
    pub txid: Option<String>,
    pub fee_sats: Option<i64>,
    pub created_at: Option<String>,
}

pub struct LdkOnchainService {
    ldk_base_url: String,
    http_client: Client,
}

impl LdkOnchainService {
    pub fn new(ldk_base_url: String) -> Self {
        let http_client = Client::builder()
            .timeout(Duration::from_secs(30))
            .build()
            .unwrap_or_else(|_| Client::new());

        Self {
            ldk_base_url,
            http_client,
        }
    }

    /// Create a new on-chain address via LDK node
    pub async fn create_address(&self) -> Result<String, String> {
        let url = format!("{}/onchain/address", self.ldk_base_url);
        
        println!("📡 Requesting new on-chain address from LDK node: {}", url);

        let response = self.http_client
            .post(&url)
            .json(&json!({}))
            .send()
            .await
            .map_err(|e| format!("Failed to connect to LDK node: {}", e))?;

        if !response.status().is_success() {
            let status = response.status();
            let error_text = response.text().await.unwrap_or_else(|_| "Unknown error".to_string());
            return Err(format!("LDK address creation failed {}: {}", status, error_text));
        }

        let addr_response: LdkAddressResponse = response
            .json()
            .await
            .map_err(|e| format!("Failed to parse address response: {}", e))?;

        println!("✅ Created on-chain address: {}", addr_response.address);

        Ok(addr_response.address)
    }

    /// Check on-chain transactions for a specific address
    pub async fn check_address_status(
        &self,
        address: &str,
    ) -> Result<Option<LdkTransaction>, String> {
        let url = format!("{}/onchain/transactions", self.ldk_base_url);
        
        let response = self.http_client
            .get(&url)
            .send()
            .await
            .map_err(|e| format!("Failed to fetch transactions: {}", e))?;

        if !response.status().is_success() {
            return Err(format!("Transaction fetch failed: {}", response.status()));
        }

        let all_txs: Vec<LdkTransaction> = response
            .json()
            .await
            .map_err(|e| format!("Failed to parse transactions: {}", e))?;

        // Find the first inbound transaction for this address
        let found_tx = all_txs
            .into_iter()
            .find(|tx| {
                tx.direction == "inbound" && 
                tx.address.as_ref().map(|a| a == address).unwrap_or(false)
            });

        Ok(found_tx)
    }

    /// Send Bitcoin to an address via LDK node with retry logic
    pub async fn send_to_address(
        &self,
        address: &str,
        amount_sats: i64,
    ) -> Result<String, String> {
        // Validate address format (basic check)
        if address.is_empty() || address.len() < 26 {
            return Err("Invalid Bitcoin address format".to_string());
        }

        // Validate amount
        if amount_sats <= 0 {
            return Err("Amount must be greater than 0".to_string());
        }

        let url = format!("{}/onchain/send", self.ldk_base_url);

        println!("📤 Sending {} sats to address: {}", amount_sats, address);

        // Retry logic: 3 attempts with exponential backoff
        let mut attempts = 0;
        let max_attempts = 3;

        loop {
            attempts += 1;

            let response = self.http_client
                .post(&url)
                .json(&json!({
                    "address": address,
                    "amount_sats": amount_sats
                }))
                .send()
                .await;

            match response {
                Ok(resp) => {
                    if resp.status().is_success() {
                        let send_response: LdkSendResponse = resp
                            .json()
                            .await
                            .map_err(|e| format!("Failed to parse send response: {}", e))?;

                        println!("✅ Sent! TxID: {}", send_response.txid);
                        return Ok(send_response.txid);
                    } else {
                        let status = resp.status();
                        let error_text = resp.text().await.unwrap_or_else(|_| "Unknown error".to_string());
                        
                        if attempts >= max_attempts {
                            return Err(format!("LDK send failed {}: {}", status, error_text));
                        }
                        
                        eprintln!("⚠️  Attempt {}/{} failed: {} - {}", attempts, max_attempts, status, error_text);
                    }
                }
                Err(e) => {
                    if attempts >= max_attempts {
                        return Err(format!("LDK send failed after {} attempts: {}", max_attempts, e));
                    }
                    
                    eprintln!("⚠️  Attempt {}/{} failed: {}", attempts, max_attempts, e);
                }
            }

            // Exponential backoff: 1s, 2s, 4s
            let backoff = Duration::from_secs(2u64.pow(attempts - 1));
            println!("⏳ Retrying in {:?}...", backoff);
            tokio::time::sleep(backoff).await;
        }
    }
}

// Database operations

pub async fn create_ldk_payment(
    db: &Pool<Postgres>,
    lawyer_id: i32,
    address: String,
    expires_at: chrono::NaiveDateTime,
) -> Result<i32, sqlx::Error> {
    let result = sqlx::query(
        r#"
        INSERT INTO ldk_onchain_payments 
        (lawyer_id, address, paid, forwarded, created_at, expires_at)
        VALUES ($1, $2, FALSE, FALSE, CURRENT_TIMESTAMP, $3)
        RETURNING id
        "#
    )
    .bind(lawyer_id)
    .bind(&address)
    .bind(expires_at)
    .fetch_one(db)
    .await?;

    Ok(result.get("id"))
}

pub async fn update_payment_received(
    db: &Pool<Postgres>,
    payment_id: i32,
    txid: &str,
    confirmations: i32,
    amount_received_sats: i64,
    platform_fee_sats: i64,
    lawyer_amount_sats: i64,
) -> Result<(), sqlx::Error> {
    let paid = confirmations >= 1;

    sqlx::query(
        r#"
        UPDATE ldk_onchain_payments 
        SET txid = $1, 
            confirmations = $2, 
            amount_received_sats = $3,
            platform_fee_sats = $4,
            lawyer_amount_sats = $5,
            paid = $6,
            paid_at = CASE WHEN $6 = TRUE AND paid_at IS NULL THEN CURRENT_TIMESTAMP ELSE paid_at END
        WHERE id = $7
        "#
    )
    .bind(txid)
    .bind(confirmations)
    .bind(amount_received_sats)
    .bind(platform_fee_sats)
    .bind(lawyer_amount_sats)
    .bind(paid)
    .bind(payment_id)
    .execute(db)
    .await?;

    Ok(())
}

pub async fn mark_as_forwarded(
    db: &Pool<Postgres>,
    payment_id: i32,
    forward_txid: &str,
) -> Result<bool, sqlx::Error> {
    let result = sqlx::query(
        r#"
        UPDATE ldk_onchain_payments 
        SET forwarded = TRUE,
            forward_txid = $1,
            forwarded_at = CURRENT_TIMESTAMP,
            forward_error = NULL
        WHERE id = $2 AND forwarded = FALSE
        RETURNING id
        "#
    )
    .bind(forward_txid)
    .bind(payment_id)
    .fetch_optional(db)
    .await?;

    Ok(result.is_some())
}

pub async fn record_forward_error(
    db: &Pool<Postgres>,
    payment_id: i32,
    error_message: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        r#"
        UPDATE ldk_onchain_payments 
        SET forward_error = $1,
            forward_attempts = COALESCE(forward_attempts, 0) + 1,
            last_forward_attempt = CURRENT_TIMESTAMP
        WHERE id = $2
        "#
    )
    .bind(error_message)
    .bind(payment_id)
    .execute(db)
    .await?;

    Ok(())
}

pub async fn get_payment_by_id(
    db: &Pool<Postgres>,
    payment_id: i32,
) -> Result<Option<LdkPayment>, sqlx::Error> {
    sqlx::query_as::<_, LdkPayment>(
        r#"
        SELECT id, lawyer_id, address, txid, confirmations, 
               amount_received_sats, platform_fee_sats, lawyer_amount_sats,
               paid, forwarded, forward_txid, forward_error,
               forward_attempts, last_forward_attempt,
               created_at, paid_at, forwarded_at, expires_at
        FROM ldk_onchain_payments
        WHERE id = $1
        "#
    )
    .bind(payment_id)
    .fetch_optional(db)
    .await
}

/// Forward payment to lawyer's on-chain address with transaction safety
pub async fn forward_to_lawyer(
    ldk: &LdkOnchainService,
    db: &Pool<Postgres>,
    payment_id: i32,
    lawyer_id: i32,
    amount_sats: i64,
) -> Result<(), String> {
    println!("🔄 Starting forward for payment #{} to lawyer #{}", payment_id, lawyer_id);

    // Start database transaction
    let mut tx = db.begin().await
        .map_err(|e| format!("Failed to start transaction: {}", e))?;

    // 1. Get lawyer's on-chain address with row lock
    let row = sqlx::query(
        "SELECT onchain_address FROM users WHERE id = $1 FOR UPDATE"
    )
    .bind(lawyer_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| format!("Database error: {}", e))?;

    let lawyer_address: String = match row {
        Some(r) => r.try_get("onchain_address")
            .map_err(|_| format!("Lawyer #{} has no onchain_address field", lawyer_id))?,
        None => {
            let _ = tx.rollback().await;
            return Err(format!("Lawyer #{} not found", lawyer_id));
        }
    };

    if lawyer_address.is_empty() {
        let _ = tx.rollback().await;
        return Err(format!("Lawyer #{} has no onchain_address set", lawyer_id));
    }

    // 2. Verify payment hasn't been forwarded yet (with row lock)
    let already_forwarded = sqlx::query(
        "SELECT forwarded FROM ldk_onchain_payments WHERE id = $1 FOR UPDATE"
    )
    .bind(payment_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| format!("Database error: {}", e))?
    .map(|r| r.get::<bool, _>("forwarded"))
    .unwrap_or(false);

    if already_forwarded {
        let _ = tx.rollback().await;
        return Err(format!("Payment #{} already forwarded", payment_id));
    }

    println!("📋 Lawyer address: {}", lawyer_address);
    println!("💰 Amount to forward: {} sats", amount_sats);

    // 3. Send Bitcoin to lawyer's address
    let forward_txid = match ldk.send_to_address(&lawyer_address, amount_sats).await {
        Ok(txid) => txid,
        Err(e) => {
            let _ = tx.rollback().await;
            
            // Record the error in the database (separate transaction)
            let _ = record_forward_error(db, payment_id, &e).await;
            
            return Err(e);
        }
    };

    println!("✅ Forwarded {} sats to lawyer (TxID: {})", amount_sats, forward_txid);

    // 4. Mark as forwarded in database (atomic with the check above)
    let marked = sqlx::query(
        r#"
        UPDATE ldk_onchain_payments 
        SET forwarded = TRUE,
            forward_txid = $1,
            forwarded_at = CURRENT_TIMESTAMP,
            forward_error = NULL
        WHERE id = $2 AND forwarded = FALSE
        RETURNING id
        "#
    )
    .bind(&forward_txid)
    .bind(payment_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| format!("Failed to mark as forwarded: {}", e))?;

    if marked.is_none() {
        // This shouldn't happen due to our earlier check, but handle it
        let _ = tx.rollback().await;
        return Err(format!("Payment #{} was already forwarded by another process", payment_id));
    }

    // 5. Commit transaction
    tx.commit().await
        .map_err(|e| format!("Failed to commit transaction: {}", e))?;

    println!("✅ Payment #{} marked as forwarded", payment_id);

    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct LdkPayment {
    pub id: i32,
    pub lawyer_id: i32,
    pub address: String,
    pub txid: Option<String>,
    pub confirmations: Option<i32>,
    pub amount_received_sats: Option<i64>,
    pub platform_fee_sats: Option<i64>,
    pub lawyer_amount_sats: Option<i64>,
    pub paid: bool,
    pub forwarded: bool,
    pub forward_txid: Option<String>,
    pub forward_error: Option<String>,
    pub forward_attempts: Option<i32>,
    pub last_forward_attempt: Option<chrono::NaiveDateTime>,
    pub created_at: chrono::NaiveDateTime,
    pub paid_at: Option<chrono::NaiveDateTime>,
    pub forwarded_at: Option<chrono::NaiveDateTime>,
    pub expires_at: chrono::NaiveDateTime,
}

// Database table creation
pub async fn init_ldk_onchain_table(db: &Pool<Postgres>) -> Result<(), sqlx::Error> {
    // Create table
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS ldk_onchain_payments (
            id SERIAL PRIMARY KEY,
            lawyer_id INTEGER NOT NULL,
            address TEXT NOT NULL UNIQUE,
            txid TEXT,
            confirmations INTEGER DEFAULT 0,
            amount_received_sats BIGINT,
            platform_fee_sats BIGINT,
            lawyer_amount_sats BIGINT,
            paid BOOLEAN DEFAULT FALSE,
            forwarded BOOLEAN DEFAULT FALSE,
            forward_txid TEXT,
            forward_error TEXT,
            forward_attempts INTEGER DEFAULT 0,
            last_forward_attempt TIMESTAMP,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            paid_at TIMESTAMP,
            forwarded_at TIMESTAMP,
            expires_at TIMESTAMP NOT NULL
        )
        "#
    )
    .execute(db)
    .await?;

    // Create indexes separately
    sqlx::query(
        r#"
        CREATE INDEX IF NOT EXISTS idx_payments_forward_ready 
        ON ldk_onchain_payments(paid, forwarded, confirmations) 
        WHERE forwarded = FALSE
        "#
    )
    .execute(db)
    .await?;

    sqlx::query(
        r#"
        CREATE INDEX IF NOT EXISTS idx_payments_lawyer_id 
        ON ldk_onchain_payments(lawyer_id)
        "#
    )
    .execute(db)
    .await?;

    sqlx::query(
        r#"
        CREATE INDEX IF NOT EXISTS idx_payments_expires_at 
        ON ldk_onchain_payments(expires_at)
        "#
    )
    .execute(db)
    .await?;

    sqlx::query(
        r#"
        CREATE INDEX IF NOT EXISTS idx_payments_created_at 
        ON ldk_onchain_payments(created_at DESC)
        "#
    )
    .execute(db)
    .await?;

    println!("🗃️  Verified: 'ldk_onchain_payments' table is ready with indexes.");
    Ok(())
}