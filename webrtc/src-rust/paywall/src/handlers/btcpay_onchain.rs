// src/handlers/btcpay_onchain.rs  (replaces handlers/ldk_onchain.rs)
use actix_web::{get, post, web, HttpResponse, Responder};
use qrcode::{render::svg, QrCode};
use serde_json::json;
use sqlx::Row;

use crate::config::Config;
use crate::database::Database;
use crate::services::btcpay::{
    create_btcpay_onchain_payment, get_btcpay_onchain_payment, update_btcpay_onchain_received,
    BtcPayOnchainPayment,
};

#[post("/generate-onchain-payment")]
pub async fn generate_onchain_payment(
    config: web::Data<Config>,
    db: web::Data<Database>,
    query: web::Json<serde_json::Value>,
) -> impl Responder {
    let lawyer_id = match query.get("lawyer_id").and_then(|v| v.as_i64()) {
        Some(id) if id > 0 => id,
        _ => return HttpResponse::BadRequest().json(json!({"error": "Invalid lawyer_id"})),
    };

    // Verify lawyer exists and has onchain_address
    let lawyer = sqlx::query("SELECT id, onchain_address FROM users WHERE id = $1")
        .bind(lawyer_id)
        .fetch_optional(&db.pool)
        .await;

    match lawyer {
        Ok(Some(row)) => {
            let addr: Option<String> = row.try_get("onchain_address").ok();
            if addr.map(|a| a.is_empty()).unwrap_or(true) {
                return HttpResponse::BadRequest().json(json!({
                    "error": "Lawyer has no on-chain address configured"
                }));
            }
        }
        Ok(None) => return HttpResponse::NotFound().json(json!({"error": "Lawyer not found"})),
        Err(e) => {
            eprintln!("DB error: {}", e);
            return HttpResponse::InternalServerError().json(json!({"error": "Database error"}));
        }
    }

    let btcpay = config.btcpay_client();

    // BTCPay creates invoice + returns address in one flow
    let (btcpay_invoice_id, address) = match btcpay.create_onchain_invoice().await {
        Ok(result) => result,
        Err(e) => {
            eprintln!("❌ BTCPay invoice creation failed: {}", e);
            return HttpResponse::InternalServerError().json(json!({
                "error": format!("Failed to create payment address: {}", e)
            }));
        }
    };

    let expires_at = chrono::Utc::now() + chrono::Duration::hours(24);

    let payment_id = match create_btcpay_onchain_payment(
        &db.pool,
        lawyer_id as i32,
        btcpay_invoice_id.clone(),
        address.clone(),
        expires_at,
    )
    .await
    {
        Ok(id) => id,
        Err(e) => {
            eprintln!("❌ Failed to store payment: {}", e);
            return HttpResponse::InternalServerError().json(json!({
                "error": "Failed to store payment"
            }));
        }
    };

    println!(
        "✅ Created on-chain payment #{} address: {} (BTCPay: {})",
        payment_id, address, btcpay_invoice_id
    );

    let bitcoin_uri = format!("bitcoin:{}", address);
    let qr_svg = QrCode::new(bitcoin_uri.as_bytes())
        .map(|c| c.render::<svg::Color>().min_dimensions(240, 240).build())
        .unwrap_or_else(|_| "<svg></svg>".to_string());

    HttpResponse::Ok().json(json!({
        "id": payment_id,
        "address": address,
        "qr_svg": qr_svg,
        "message": format!(
            "Send Bitcoin to this address. Platform fee: {}%",
            config.platform_fee_percentage
        ),
        "platform_fee_percentage": config.platform_fee_percentage,
        "expires_at": expires_at,
    }))
}

#[get("/check-onchain-payment")]
pub async fn check_onchain_payment(
    config: web::Data<Config>,
    db: web::Data<Database>,
    query: web::Query<std::collections::HashMap<String, String>>,
) -> impl Responder {
    let payment_id: i32 = match query.get("payment_id").and_then(|v| v.parse().ok()) {
        Some(id) => id,
        None => return HttpResponse::BadRequest().json(json!({"error": "Invalid payment_id"})),
    };

    let payment = match get_btcpay_onchain_payment(&db.pool, payment_id).await {
        Ok(Some(p)) => p,
        Ok(None) => return HttpResponse::NotFound().json(json!({"error": "Payment not found"})),
        Err(e) => {
            eprintln!("DB error: {}", e);
            return HttpResponse::InternalServerError().json(json!({"error": "Database error"}));
        }
    };

    let now = chrono::Utc::now();
    let expired = now > payment.expires_at;

    // Poll BTCPay for current status
    let btcpay = config.btcpay_client();

    match btcpay
        .check_onchain_invoice(&payment.btcpay_invoice_id)
        .await
    {
        Ok(status) => {
            // If we have a payment, update DB and calculate fees
            if let (Some(txid), Some(amount_sats)) = (&status.txid, status.amount_sats) {
                let platform_fee =
                    ((amount_sats as f64) * (config.platform_fee_percentage / 100.0)).ceil() as i64;
                let lawyer_amount = amount_sats - platform_fee;

                // Update DB if new info
                let is_settled = status.is_settled;
                let _ = update_btcpay_onchain_received(
                    &db.pool,
                    payment.id,
                    txid,
                    amount_sats,
                    platform_fee,
                    lawyer_amount,
                    is_settled,
                )
                .await;

                let payment_status = if expired || status.invoice_status == "Expired" {
                    "expired"
                } else if is_settled {
                    "paid"
                } else {
                    "confirming"
                };

                return HttpResponse::Ok().json(json!({
                    "payment_id": payment.id,
                    "address": payment.address,
                    "amount_received_sats": amount_sats,
                    "platform_fee_sats": platform_fee,
                    "lawyer_amount_sats": lawyer_amount,
                    "paid": is_settled && !expired,
                    "txid": txid,
                    "status": payment_status,
                    "message": if is_settled { "Payment confirmed!" } else { "Transaction detected, confirming..." },
                    "expires_at": payment.expires_at,
                    "expired": expired || status.invoice_status == "Expired",
                    "forward_error": payment.forward_error,
                    "forward_txid": payment.forward_txid,
                }));
            }

            // No transaction yet
            let payment_status = if expired || status.invoice_status == "Expired" {
                "expired"
            } else {
                "waiting"
            };

            HttpResponse::Ok().json(json!({
                "payment_id": payment.id,
                "address": payment.address,
                "amount_received_sats": null,
                "paid": false,
                "txid": null,
                "status": payment_status,
                "message": if expired {
                    "Payment expired".to_string()
                } else {
                    format!("Waiting for payment to {}...", payment.address)
                },
                "expires_at": payment.expires_at,
                "expired": expired,
                "forward_error": payment.forward_error,
                "forward_txid": payment.forward_txid,
            }))
        }
        Err(e) => {
            eprintln!("❌ BTCPay status check failed: {}", e);
            HttpResponse::InternalServerError().json(json!({
                "error": format!("Failed to check payment: {}", e)
            }))
        }
    }
}

#[get("/user-onchain-payments")]
pub async fn get_user_onchain_payments(
    db: web::Data<Database>,
    query: web::Query<std::collections::HashMap<String, String>>,
) -> impl Responder {
    let lawyer_id: i32 = match query.get("lawyer_id").and_then(|v| v.parse().ok()) {
        Some(id) => id,
        None => return HttpResponse::BadRequest().json(json!({"error": "Missing lawyer_id"})),
    };

    let payments = sqlx::query_as::<_, BtcPayOnchainPayment>(
        r#"
        SELECT id, lawyer_id, btcpay_invoice_id, address, txid,
               amount_received_sats, platform_fee_sats, lawyer_amount_sats,
               paid, forwarded, forward_txid, forward_error,
               forward_attempts, last_forward_attempt,
               created_at, paid_at, forwarded_at, expires_at
        FROM btcpay_onchain_payments
        WHERE lawyer_id = $1
        ORDER BY created_at DESC
        LIMIT 5
        "#,
    )
    .bind(lawyer_id)
    .fetch_all(&db.pool)
    .await;

    match payments {
        Ok(rows) => {
            let now = chrono::Utc::now();
            let response: Vec<serde_json::Value> = rows
                .into_iter()
                .map(|p| {
                    let expired = now > p.expires_at;
                    let status = if p.forwarded {
                        "forwarded"
                    } else if p.paid && !expired {
                        "paid"
                    } else if p.txid.is_some() && !expired {
                        "confirming"
                    } else if expired {
                        "expired"
                    } else {
                        "waiting"
                    };

                    json!({
                        "payment_id": p.id,
                        "address": p.address,
                        "amount_received_sats": p.amount_received_sats,
                        "platform_fee_sats": p.platform_fee_sats,
                        "lawyer_amount_sats": p.lawyer_amount_sats,
                        "paid": p.paid,
                        "txid": p.txid,
                        "forward_txid": p.forward_txid,
                        "forward_error": p.forward_error,
                        "status": status,
                        "expired": expired,
                        "expires_at": p.expires_at,
                    })
                })
                .collect();

            HttpResponse::Ok().json(response)
        }
        Err(e) => {
            eprintln!("DB error: {:?}", e);
            HttpResponse::InternalServerError().json(json!({"error": "Failed to fetch payments"}))
        }
    }
}
