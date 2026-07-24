// src/handlers/invoice.rs

use actix_web::{get, post, web, HttpResponse, Responder};
use qrcode::{render::svg, QrCode};
use serde_json::json;
use sqlx::Row;
use std::time::Duration;

use crate::config::Config;
use crate::database::Database;
use crate::models::*;
use crate::services::{btcpay as btcpay_service, invoice as invoice_service};

#[get("/generate-invoice")]
pub async fn generate_invoice(
    config: web::Data<Config>,
    db: web::Data<Database>,
    query: web::Query<InvoiceQuery>,
) -> impl Responder {
    let lawyer_id = query.lawyer_id;

    let lawyer_result =
        sqlx::query("SELECT lightning_contact, consultation_fee_sats FROM users WHERE id = $1")
            .bind(lawyer_id)
            .fetch_one(&db.pool)
            .await;

    let (lawyer_wallet, consultation_fee_sats) = match lawyer_result {
        Ok(row) => {
            let wallet: Option<String> = row.try_get("lightning_contact").unwrap_or(None);
            let fee: i32 = row.try_get("consultation_fee_sats").unwrap_or(1000);
            match wallet
                .map(|w| w.trim().to_string())
                .filter(|w| !w.is_empty())
            {
                Some(w) => (w, fee),
                None => {
                    return HttpResponse::UnprocessableEntity().json(json!({
                        "error": "This lawyer hasn't set up Lightning payments yet.",
                        "code": "LAWYER_NO_LIGHTNING_CONTACT"
                    }))
                }
            }
        }
        Err(_) => {
            return HttpResponse::NotFound()
                .json(json!({"error": "Lawyer not found", "code": "LAWYER_NOT_FOUND"}))
        }
    };

    // Rate limiting (unchanged)
    let cooldown = Duration::from_secs(30);
    {
        let mut cooldown_map = config
            .wallet_cooldown
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(last_time) = cooldown_map.get(&lawyer_wallet) {
            if last_time.elapsed() < cooldown {
                return HttpResponse::TooManyRequests().json(json!({
                    "error": "Please wait before generating another invoice",
                    "wait_seconds": (cooldown - last_time.elapsed()).as_secs()
                }));
            }
        }
        cooldown_map.insert(lawyer_wallet.clone(), std::time::Instant::now());
    }

    let platform_fee_sats =
        ((consultation_fee_sats as f64) * (config.platform_fee_percentage / 100.0)).ceil() as i32;
    let amount_forwarded_to_lawyer_sats = consultation_fee_sats;
    let total_amount_sats = consultation_fee_sats + platform_fee_sats;

    // Generate Lightning invoice via BTCPay (replaces Alby Hub call)
    let btcpay = config.btcpay_client();
    let (bolt11, payment_hash) = match btcpay
        .create_lightning_invoice(
            total_amount_sats,
            &format!(
                "Consultation with lawyer ID {} (includes {}% platform fee)",
                lawyer_id, config.platform_fee_percentage
            ),
            300, // 5 minute expiry
        )
        .await
    {
        Ok(result) => result,
        Err(e) => {
            return HttpResponse::InternalServerError().json(json!({
                "error": format!("Failed to generate invoice: {}", e)
            }))
        }
    };

    // Store invoice — same schema, no changes needed
    let row = sqlx::query(
        "INSERT INTO invoices (
            lawyer_id, lawyer_wallet, platform_wallet, user_invoice, user_payment_hash,
            consultation_fee_sats, platform_fee_sats, amount_forwarded_to_lawyer_sats,
            total_amount_sats, paid, forwarded_to_lawyer
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, FALSE, FALSE)
        RETURNING id, created_at",
    )
    .bind(lawyer_id as i32)
    .bind(&lawyer_wallet)
    .bind(&config.platform_wallet)
    .bind(&bolt11)
    .bind(&payment_hash)
    .bind(consultation_fee_sats)
    .bind(platform_fee_sats)
    .bind(amount_forwarded_to_lawyer_sats)
    .bind(total_amount_sats)
    .fetch_one(&db.pool)
    .await;

    let row = match row {
        Ok(r) => r,
        Err(e) => {
            eprintln!("Failed to store invoice: {:?}", e);
            return HttpResponse::InternalServerError().json(json!({
                "error": "Failed to store invoice"
            }));
        }
    };

    let invoice_id: i32 = row.get("id");
    let created_at: chrono::DateTime<chrono::Utc> = row.get("created_at");
    println!(
        "📝 Generated invoice {} at {}",
        invoice_id,
        created_at.format("%H:%M:%S")
    );

    let qr_svg = QrCode::new(bolt11.as_bytes())
        .map(|c| c.render::<svg::Color>().min_dimensions(240, 240).build())
        .unwrap_or_default();

    HttpResponse::Ok().json(InvoiceResponse {
        id: invoice_id,
        invoice: bolt11,
        wallet: lawyer_wallet,
        qr_svg,
        message: "Invoice generated (expires in 5 minutes)".to_string(),
        consultation_fee_sats,
        platform_fee_sats,
        platform_fee_percentage: config.platform_fee_percentage,
        amount_forwarded_to_lawyer_sats,
        total_amount_sats,
    })
}

/// CHECK PAYMENT — now polls BTCPay instead of relying on preimage submission
/// The frontend calls this every few seconds after showing the QR code.
/// No more /verify-payment endpoint needed.
#[get("/check-payment")]
pub async fn check_payment(
    config: web::Data<Config>,
    db: web::Data<Database>,
    query: web::Query<CheckQuery>,
) -> impl Responder {
    // Check expiration first (unchanged)
    let expiration_check = invoice_service::check_expiration(&db.pool, query.invoice_id).await;

    match expiration_check {
        Ok((is_expired, remaining_seconds)) => {
            if is_expired {
                sqlx::query("DELETE FROM invoices WHERE id = $1")
                    .bind(query.invoice_id)
                    .execute(&db.pool)
                    .await
                    .ok();
                return HttpResponse::Ok().json(json!({
                    "paid": false,
                    "expired": true,
                    "message": "Invoice expired. Please generate a new one."
                }));
            }

            // Get invoice from DB
            let row = sqlx::query(
                "SELECT paid, forwarded_to_lawyer, lawyer_wallet, forward_error,
                        user_payment_hash, amount_forwarded_to_lawyer_sats
                 FROM invoices WHERE id = $1",
            )
            .bind(query.invoice_id)
            .fetch_optional(&db.pool)
            .await;

            if let Ok(Some(row)) = row {
                let already_paid: bool = row.get("paid");
                let forwarded: bool = row.get("forwarded_to_lawyer");
                let wallet: String = row.get("lawyer_wallet");
                let forward_error: Option<String> = row.get("forward_error");

                // Already confirmed in a previous poll
                if already_paid && forwarded {
                    return HttpResponse::Ok().json(json!({
                        "paid": true,
                        "forwarded": true,
                        "meeting_link": format!("https://meet.jit.si/session-{}", query.invoice_id)
                    }));
                }

                if already_paid {
                    if let Some(err) = forward_error {
                        return HttpResponse::Ok().json(json!({
                            "paid": true,
                            "forwarded": false,
                            "error": err
                        }));
                    }
                    return HttpResponse::Ok().json(json!({
                        "paid": true,
                        "forwarded": false,
                        "message": "Payment received, forwarding to lawyer..."
                    }));
                }

                // Not yet paid — poll BTCPay to check
                let payment_hash: String = row.get("user_payment_hash");
                let lawyer_amount: i32 = row.get("amount_forwarded_to_lawyer_sats");

                let btcpay = config.btcpay_client();
                match btcpay.check_lightning_invoice(&payment_hash).await {
                    Ok(status) if status.status == "Paid" => {
                        // Payment confirmed by BTCPay — mark paid and forward in background
                        let update = sqlx::query(
                            "UPDATE invoices SET paid = TRUE, paid_at = CURRENT_TIMESTAMP 
                             WHERE id = $1 AND paid = FALSE RETURNING id",
                        )
                        .bind(query.invoice_id)
                        .fetch_optional(&db.pool)
                        .await;

                        if let Ok(Some(_)) = update {
                            // Spawn background forwarding (same as before, but uses BTCPay)
                            let db_clone = db.pool.clone();
                            let http_client = config.http_client.clone();
                            let btcpay_url = config.btcpay_url.clone();
                            let btcpay_key = config.btcpay_api_key.clone();
                            let btcpay_store = config.btcpay_store_id.clone();
                            let invoice_id = query.invoice_id;

                            tokio::spawn(async move {
                                let btcpay = btcpay_service::BtcPayClient::new(
                                    btcpay_url,
                                    btcpay_key,
                                    btcpay_store,
                                );
                                match btcpay_service::forward_lightning_to_lawyer(
                                    &btcpay,
                                    &http_client,
                                    &db_clone,
                                    invoice_id,
                                    &wallet,
                                    lawyer_amount,
                                )
                                .await
                                {
                                    Ok(_) => println!(
                                        "✅ Lightning forwarded for invoice {}",
                                        invoice_id
                                    ),
                                    Err(e) => eprintln!("❌ Lightning forward failed: {}", e),
                                }
                            });
                        }

                        HttpResponse::Ok().json(json!({
                            "paid": true,
                            "forwarded": false,
                            "message": "Payment confirmed, forwarding to lawyer..."
                        }))
                    }
                    Ok(status) if status.status == "Expired" => {
                        sqlx::query("DELETE FROM invoices WHERE id = $1")
                            .bind(query.invoice_id)
                            .execute(&db.pool)
                            .await
                            .ok();
                        HttpResponse::Ok().json(json!({
                            "paid": false,
                            "expired": true,
                            "message": "Invoice expired. Please generate a new one."
                        }))
                    }
                    Ok(_) => {
                        // Still unpaid
                        HttpResponse::Ok().json(json!({
                            "paid": false,
                            "expired": false,
                            "remaining_seconds": remaining_seconds,
                            "message": "Waiting for payment..."
                        }))
                    }
                    Err(e) => {
                        eprintln!("BTCPay check error: {}", e);
                        HttpResponse::Ok().json(json!({
                            "paid": false,
                            "expired": false,
                            "remaining_seconds": remaining_seconds,
                            "message": "Waiting for payment..."
                        }))
                    }
                }
            } else {
                HttpResponse::Ok().json(json!({
                    "paid": null,
                    "message": "Invoice not found"
                }))
            }
        }
        Err(_) => HttpResponse::Ok().json(json!({
            "paid": null,
            "message": "Invoice not found"
        })),
    }
}

// NOTE: /verify-payment endpoint is REMOVED.
// BTCPay confirms payment server-side — no preimage needed from user.
// The frontend should poll /check-payment every 3 seconds instead.
