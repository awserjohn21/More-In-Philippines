// src/handlers/ldk_onchain.rs
use actix_web::{get, post, web, HttpResponse, Responder};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::Row;
use qrcode::{render::svg, QrCode};

use crate::config::Config;
use crate::database::Database;
use crate::services::ldk_onchain::{
    LdkOnchainService, 
    create_ldk_payment,
    get_payment_by_id,
    update_payment_received,
};

#[derive(Deserialize)]
pub struct LdkPaymentRequest {
    pub lawyer_id: i64,
}

#[derive(Serialize)]
pub struct LdkPaymentResponse {
    pub id: i32,
    pub address: String,
    pub qr_svg: String,
    pub message: String,
    pub platform_fee_percentage: f64,
    pub expires_at: chrono::NaiveDateTime,
}

#[derive(Deserialize)]
pub struct CheckLdkPaymentRequest {
    pub payment_id: i32,
}

#[derive(Serialize)]
pub struct PaymentStatusResponse {
    pub payment_id: i32,
    pub address: String,
    pub amount_received_sats: Option<i64>,
    pub platform_fee_sats: Option<i64>,
    pub lawyer_amount_sats: Option<i64>,
    pub paid: bool,
    pub confirmations: Option<i32>,
    pub txid: Option<String>,
    pub status: String,
    pub message: String,
    pub expires_at: chrono::NaiveDateTime,
    pub expired: bool,
    pub forward_error: Option<String>,
    pub forward_txid: Option<String>,  // ✅ The forwarding transaction ID
}

/// Generate a new Bitcoin address for payment
#[post("/generate-ldk-onchain-payment")]
pub async fn generate_ldk_onchain_payment(
    config: web::Data<Config>,
    db: web::Data<Database>,
    query: web::Json<LdkPaymentRequest>,
) -> impl Responder {
    let lawyer_id = query.lawyer_id;

    // Validate lawyer_id
    if lawyer_id <= 0 {
        return HttpResponse::BadRequest().json(json!({
            "error": "Invalid lawyer_id"
        }));
    }

    // Verify lawyer exists and has onchain_address
    let lawyer_result = sqlx::query(
        "SELECT id, onchain_address FROM users WHERE id = $1"
    )
    .bind(lawyer_id)
    .fetch_optional(&db.pool)
    .await;

    match lawyer_result {
        Ok(Some(row)) => {
            let onchain_address: Option<String> = row.try_get("onchain_address").ok();
            if onchain_address.is_none() || onchain_address.unwrap().is_empty() {
                return HttpResponse::BadRequest().json(json!({
                    "error": "Lawyer has no on-chain address configured"
                }));
            }
        }
        Ok(None) => {
            return HttpResponse::NotFound().json(json!({
                "error": "Lawyer not found"
            }));
        }
        Err(e) => {
            eprintln!("❌ Database error: {}", e);
            return HttpResponse::InternalServerError().json(json!({
                "error": "Database error"
            }));
        }
    }

    println!("💰 Creating on-chain payment for lawyer #{}", lawyer_id);
    println!("   Platform fee: {}%", config.platform_fee_percentage);

    // Get LDK node URL
    let ldk_base_url = std::env::var("LDK_NODE_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:3002".to_string());

    let ldk_service = LdkOnchainService::new(ldk_base_url);

    // Create address from LDK node
    let address = match ldk_service.create_address().await {
        Ok(addr) => addr,
        Err(e) => {
            eprintln!("❌ Failed to create address: {}", e);
            return HttpResponse::InternalServerError().json(json!({
                "error": format!("Failed to create address: {}", e)
            }));
        }
    };

    // Payment expires in 24 hours
    let expires_at = chrono::Utc::now().naive_utc() + chrono::Duration::hours(24);

    // Store in database
    let payment_id = match create_ldk_payment(
        &db.pool,
        lawyer_id as i32,
        address.clone(),
        expires_at,
    ).await {
        Ok(id) => id,
        Err(e) => {
            eprintln!("❌ Failed to store payment: {}", e);
            return HttpResponse::InternalServerError().json(json!({
                "error": format!("Failed to store payment: {}", e)
            }));
        }
    };

    println!("✅ Created payment #{} with address: {}", payment_id, address);
    println!("   Expires: {}", expires_at);

    // Generate QR code (just the address, amount determined by user)
    let bitcoin_uri = format!("bitcoin:{}", address);
    
    let qr_svg = QrCode::new(bitcoin_uri.as_bytes())
        .map(|c| c.render::<svg::Color>().min_dimensions(240, 240).build())
        .unwrap_or_else(|e| {
            eprintln!("⚠️  Failed to generate QR code: {}", e);
            String::from("<svg></svg>")
        });

    HttpResponse::Ok().json(LdkPaymentResponse {
        id: payment_id,
        address,
        qr_svg,
        message: format!(
            "Send Bitcoin to this address. Platform fee: {}%", 
            config.platform_fee_percentage
        ),
        platform_fee_percentage: config.platform_fee_percentage,
        expires_at,
    })
}

/// Check payment status by querying LDK node
#[get("/check-ldk-onchain-payment")]
pub async fn check_ldk_onchain_payment(
    config: web::Data<Config>,
    db: web::Data<Database>,
    query: web::Query<CheckLdkPaymentRequest>,
) -> impl Responder {
    // Get payment from database
    let payment = match get_payment_by_id(&db.pool, query.payment_id).await {
        Ok(Some(p)) => p,
        Ok(None) => {
            return HttpResponse::NotFound().json(json!({
                "error": "Payment not found"
            }));
        }
        Err(e) => {
            eprintln!("❌ Database error: {}", e);
            return HttpResponse::InternalServerError().json(json!({
                "error": "Database error"
            }));
        }
    };

    // Check if payment expired
    let now = chrono::Utc::now().naive_utc();
    let expired = now > payment.expires_at;

    // Get LDK node URL
    let ldk_base_url = std::env::var("LDK_NODE_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:3002".to_string());

    let ldk_service = LdkOnchainService::new(ldk_base_url);

    // Check if LDK has detected any transactions for this address
    match ldk_service.check_address_status(&payment.address).await {
        Ok(Some(tx)) => {
            let confirmations = tx.confirmations.unwrap_or(0) as i32;
            let amount_received = tx.amount_sats;
            let txid = tx.txid.unwrap_or_else(|| "unknown".to_string());

            // Calculate fee split
            let platform_fee = ((amount_received as f64) * (config.platform_fee_percentage / 100.0)).ceil() as i64;
            let lawyer_amount = amount_received - platform_fee;

            // Update payment in database if not already updated
            if payment.amount_received_sats.is_none() || payment.confirmations.unwrap_or(0) != confirmations {
                let _ = update_payment_received(
                    &db.pool,
                    payment.id,
                    &txid,
                    confirmations,
                    amount_received,
                    platform_fee,
                    lawyer_amount,
                ).await;
            }

            let is_paid = confirmations >= 1 && !expired;
            let status = if expired {
                "expired".to_string()
            } else if is_paid {
                "paid".to_string()
            } else {
                "confirming".to_string()
            };

            let message = if expired {
                "Payment expired".to_string()
            } else if is_paid {
                format!("Payment confirmed! {} confirmations", confirmations)
            } else {
                format!("Transaction detected. Waiting for confirmations ({}/1)", confirmations)
            };

            println!("📊 Payment #{} status: {} (confirmations: {})", 
                payment.id, status, confirmations);

            HttpResponse::Ok().json(PaymentStatusResponse {
                payment_id: payment.id,
                address: payment.address.clone(),
                amount_received_sats: Some(amount_received),
                platform_fee_sats: Some(platform_fee),
                lawyer_amount_sats: Some(lawyer_amount),
                paid: is_paid,
                confirmations: Some(confirmations),
                txid: Some(txid),
                status,
                message,
                expires_at: payment.expires_at,
                expired,
                forward_error: payment.forward_error.clone(),  // ✅ FIXED: Get from database
                forward_txid: payment.forward_txid.clone(),    // ✅ FIXED: Get from database
            })
        }
        Ok(None) => {
            // No transaction found yet
            let status = if expired { "expired" } else { "waiting" };
            let message = if expired {
                "Payment expired without receiving funds".to_string()
            } else {
                format!("Waiting for payment to {}...", payment.address)
            };

            HttpResponse::Ok().json(PaymentStatusResponse {
                payment_id: payment.id,
                address: payment.address.clone(),
                amount_received_sats: None,
                platform_fee_sats: None,
                lawyer_amount_sats: None,
                paid: false,
                confirmations: None,
                txid: None,
                status: status.to_string(),
                message,
                expires_at: payment.expires_at,
                expired,
                forward_error: payment.forward_error.clone(),  // ✅ FIXED: Get from database
                forward_txid: payment.forward_txid.clone(),    // ✅ FIXED: Get from database
            })
        }
        Err(e) => {
            eprintln!("❌ Failed to check LDK status: {}", e);
            HttpResponse::InternalServerError().json(json!({
                "error": format!("Failed to check payment status: {}", e)
            }))
        }
    }
}

/// List all on-chain payments
#[get("/ldk-onchain-payments")]
pub async fn list_ldk_onchain_payments(
    db: web::Data<Database>,
) -> impl Responder {
    let payments = sqlx::query(
        r#"
        SELECT 
            id, lawyer_id, address, txid, confirmations, 
            amount_received_sats, platform_fee_sats, lawyer_amount_sats,
            paid, forwarded, forward_txid, forward_error,
            created_at, paid_at, forwarded_at, expires_at
        FROM ldk_onchain_payments
        ORDER BY created_at DESC
        LIMIT 100
        "#
    )
    .fetch_all(&db.pool)
    .await;

    match payments {
        Ok(rows) => {
            let now = chrono::Utc::now().naive_utc();
            let payments: Vec<serde_json::Value> = rows
                .iter()
                .map(|row| {
                    let expires_at: chrono::NaiveDateTime = row.get("expires_at");
                    let expired = now > expires_at;
                    
                    json!({
                        "id": row.get::<i32, _>("id"),
                        "lawyer_id": row.get::<i32, _>("lawyer_id"),
                        "address": row.get::<String, _>("address"),
                        "txid": row.get::<Option<String>, _>("txid"),
                        "confirmations": row.get::<Option<i32>, _>("confirmations"),
                        "amount_received_sats": row.get::<Option<i64>, _>("amount_received_sats"),
                        "platform_fee_sats": row.get::<Option<i64>, _>("platform_fee_sats"),
                        "lawyer_amount_sats": row.get::<Option<i64>, _>("lawyer_amount_sats"),
                        "paid": row.get::<bool, _>("paid"),
                        "forwarded": row.get::<bool, _>("forwarded"),
                        "forward_txid": row.get::<Option<String>, _>("forward_txid"),
                        "forward_error": row.get::<Option<String>, _>("forward_error"),
                        "created_at": row.get::<chrono::NaiveDateTime, _>("created_at"),
                        "paid_at": row.get::<Option<chrono::NaiveDateTime>, _>("paid_at"),
                        "forwarded_at": row.get::<Option<chrono::NaiveDateTime>, _>("forwarded_at"),
                        "expires_at": expires_at,
                        "expired": expired,
                    })
                })
                .collect();

            HttpResponse::Ok().json(payments)
        }
        Err(e) => {
            eprintln!("❌ Failed to fetch payments: {}", e);
            HttpResponse::InternalServerError().json(json!({
                "error": "Failed to fetch payments"
            }))
        }
    }
}

#[get("/get-user-onchain-payments")]
pub async fn get_user_onchain_payments(
    db: web::Data<crate::database::Database>,
    query: web::Query<std::collections::HashMap<String, String>>,
) -> impl Responder {
    // Extract lawyer_id from query params
    let lawyer_id = match query.get("lawyer_id") {
        Some(id) => match id.parse::<i32>() {
            Ok(id) => id,
            Err(_) => {
                return HttpResponse::BadRequest().json(serde_json::json!({
                    "error": "Invalid lawyer_id parameter"
                }));
            }
        },
        None => {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "error": "Missing lawyer_id parameter"
            }));
        }
    };

    // Query database
    let payments = sqlx::query!(
        r#"
        SELECT 
            id,
            address,
            amount_received_sats,
            platform_fee_sats,
            lawyer_amount_sats,
            paid,
            confirmations,
            txid,
            expires_at,
            forward_error,
            forward_txid,
            CASE 
                WHEN confirmations >= 6 THEN 'paid'
                WHEN confirmations >= 3 THEN 'confirming'
                WHEN txid IS NOT NULL THEN 'confirming'
                WHEN expires_at < CURRENT_TIMESTAMP THEN 'expired'
                ELSE 'waiting'
            END as "status!",
            (expires_at < CURRENT_TIMESTAMP) as "expired!"
        FROM ldk_onchain_payments
        WHERE lawyer_id = $1
        ORDER BY created_at DESC
        LIMIT 5
        "#,
        lawyer_id
    )
    .fetch_all(&db.pool)
    .await;

    match payments {
        Ok(payments) => {
            let response: Vec<PaymentStatusResponse> = payments
                .into_iter()
                .map(|p| PaymentStatusResponse {
                    payment_id: p.id,
                    address: p.address,
                    amount_received_sats: p.amount_received_sats,
                    platform_fee_sats: p.platform_fee_sats,
                    lawyer_amount_sats: p.lawyer_amount_sats,
                    paid: p.paid.unwrap_or(false),
                    confirmations: p.confirmations,
                    txid: p.txid,
                    status: p.status,
                    message: "Payment status".to_string(),
                    expires_at: p.expires_at,
                    expired: p.expired,
                    forward_error: p.forward_error,
                    forward_txid: p.forward_txid,
                })
                .collect();

            HttpResponse::Ok().json(response)
        }
        Err(e) => {
            eprintln!("❌ Database error fetching user payments: {:?}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to fetch payment history"
            }))
        }
    }
}