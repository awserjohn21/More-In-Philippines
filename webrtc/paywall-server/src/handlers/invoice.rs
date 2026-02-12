use actix_web::{get, post, web, HttpResponse, Responder};
use hex;
use lightning_invoice::Invoice;
use qrcode::{render::svg, QrCode};
use serde_json::json;
use sha2::{Digest, Sha256};
use sqlx::Row;
use std::str::FromStr;
use std::time::Duration;

use crate::config::Config;
use crate::database::Database;
use crate::models::*;
use crate::services::{alby, invoice as invoice_service};
use crate::utils::{to_lnurl_endpoint, validate_hex_string};

#[get("/generate-invoice")]
pub async fn generate_invoice(
    config: web::Data<Config>,
    db: web::Data<Database>,
    query: web::Query<InvoiceQuery>,
) -> impl Responder {
    let lawyer_id = query.lawyer_id;

    // Fetch lawyer details
    let lawyer_result =
        sqlx::query("SELECT lightning_contact, consultation_fee_sats FROM users WHERE id = $1")
            .bind(lawyer_id)
            .fetch_one(&db.pool)
            .await;

    let (lawyer_wallet, consultation_fee_sats) = match lawyer_result {
        Ok(row) => {
            let wallet: String = row.get::<String, _>("lightning_contact").trim().to_string();
            let fee: i32 = row.try_get("consultation_fee_sats").unwrap_or(1000);
            (wallet, fee)
        }
        Err(_) => {
            return HttpResponse::NotFound().json(json!({
                "error": "Lawyer not found"
            }))
        }
    };

    // Rate limiting
    let cooldown = Duration::from_secs(30);
    {
        let mut cooldown_map = config.wallet_cooldown.lock().unwrap();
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

    // Calculate amounts
    let platform_fee_sats =
        ((consultation_fee_sats as f64) * (config.platform_fee_percentage / 100.0)).ceil() as i32;
    let amount_forwarded_to_lawyer_sats = consultation_fee_sats;
    let total_amount_sats = consultation_fee_sats + platform_fee_sats;

    print_payment_breakdown(
        consultation_fee_sats,
        platform_fee_sats,
        total_amount_sats,
        amount_forwarded_to_lawyer_sats,
        config.platform_fee_percentage,
    );

    // Generate invoice
    let (user_invoice, payment_hash) = match alby::generate_invoice(
        &config.alby_client,
        &config.alby_hub_url,
        &config.alby_hub_token,
        total_amount_sats,
        &format!(
            "Consultation with lawyer ID {} (includes {}% platform fee)",
            lawyer_id, config.platform_fee_percentage
        ),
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

    // Store invoice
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
    .bind(&user_invoice)
    .bind(&payment_hash)
    .bind(consultation_fee_sats)
    .bind(platform_fee_sats)
    .bind(amount_forwarded_to_lawyer_sats)
    .bind(total_amount_sats)
    .fetch_one(&db.pool)
    .await
    .unwrap();

    let invoice_id: i32 = row.get("id");
    let created_at: chrono::NaiveDateTime = row.get("created_at");

    println!(
        "📝 Generated invoice {} at {}",
        invoice_id,
        created_at.format("%H:%M:%S")
    );

    let qr_svg = QrCode::new(user_invoice.as_bytes())
        .map(|c| c.render::<svg::Color>().min_dimensions(240, 240).build())
        .unwrap_or_default();

    HttpResponse::Ok().json(InvoiceResponse {
        id: invoice_id,
        invoice: user_invoice,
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

#[get("/check-payment")]
pub async fn check_payment(
    db: web::Data<Database>,
    query: web::Query<CheckQuery>,
) -> impl Responder {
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

            let row = sqlx::query(
                "SELECT paid, forwarded_to_lawyer, lawyer_wallet, forward_error 
                 FROM invoices WHERE id = $1",
            )
            .bind(query.invoice_id)
            .fetch_optional(&db.pool)
            .await;

            if let Ok(Some(row)) = row {
                let paid: bool = row.get("paid");
                let forwarded: bool = row.get("forwarded_to_lawyer");
                let wallet: String = row.get("lawyer_wallet");
                let forward_error: Option<String> = row.get("forward_error");

                if paid && forwarded {
                    return HttpResponse::Ok().json(json!({
                        "paid": true,
                        "forwarded": true,
                        "meeting_link": format!("https://meet.jit.si/session-{}", wallet)
                    }));
                } else if paid {
                    if let Some(err) = forward_error {
                        return HttpResponse::Ok().json(json!({
                            "paid": true,
                            "forwarded": false,
                            "error": err,
                            "message": "Payment received but failed to forward to lawyer"
                        }));
                    } else {
                        return HttpResponse::Ok().json(json!({
                            "paid": true,
                            "forwarded": false,
                            "message": "Payment received, forwarding to lawyer..."
                        }));
                    }
                } else {
                    return HttpResponse::Ok().json(json!({
                        "paid": false,
                        "expired": false,
                        "remaining_seconds": remaining_seconds,
                        "message": "Invoice not yet paid"
                    }));
                }
            }
        }
        Err(_) => {}
    }

    HttpResponse::Ok().json(json!({
        "paid": serde_json::Value::Null,
        "expired": false,
        "message": "Invoice ID not found"
    }))
}

#[post("/verify-payment")]
pub async fn verify_payment(
    config: web::Data<Config>,
    db: web::Data<Database>,
    req: web::Json<VerifyRequest>,
) -> impl Responder {
    let preimage = req.preimage.trim();

    // Check expiration
    match invoice_service::check_expiration(&db.pool, req.invoice_id).await {
        Ok((is_expired, _)) if is_expired => {
            sqlx::query("DELETE FROM invoices WHERE id = $1")
                .bind(req.invoice_id)
                .execute(&db.pool)
                .await
                .ok();

            return HttpResponse::Gone().json(VerifyResponse {
                verified: false,
                blocked: false,
                message: "Invoice expired (5 min limit). Generate a new invoice.".into(),
                remaining_seconds: Some(0),
            });
        }
        Err(_) => {
            return HttpResponse::NotFound().json(VerifyResponse {
                verified: false,
                blocked: false,
                message: "Invoice not found.".into(),
                remaining_seconds: None,
            });
        }
        _ => {}
    }

    // Get invoice details
    let invoice_row = match sqlx::query(
        "SELECT id, paid, verification_attempts, user_payment_hash, lawyer_wallet, 
                amount_forwarded_to_lawyer_sats
         FROM invoices WHERE id = $1",
    )
    .bind(req.invoice_id)
    .fetch_optional(&db.pool)
    .await
    {
        Ok(Some(row)) => row,
        Ok(None) => {
            return HttpResponse::NotFound().json(VerifyResponse {
                verified: false,
                blocked: false,
                message: "Invoice not found or has expired.".into(),
                remaining_seconds: None,
            });
        }
        Err(e) => {
            eprintln!("Database error: {:?}", e);
            return HttpResponse::InternalServerError().json(VerifyResponse {
                verified: false,
                blocked: false,
                message: "Database error.".into(),
                remaining_seconds: None,
            });
        }
    };

    let already_paid: bool = invoice_row.get("paid");
    if already_paid {
        return HttpResponse::Ok().json(VerifyResponse {
            verified: false,
            blocked: false,
            message: "Invoice already marked as paid.".into(),
            remaining_seconds: None,
        });
    }

    let attempts: i32 = invoice_row.get("verification_attempts");

    // Validate preimage format
    if !validate_hex_string(preimage, 64) {
        let should_drop =
            invoice_service::increment_and_check_drop(&db.pool, req.invoice_id, attempts).await;

        if should_drop {
            return HttpResponse::Forbidden().json(VerifyResponse {
                verified: false,
                blocked: true,
                message: "Too many failed attempts. Invoice has been invalidated.".into(),
                remaining_seconds: None,
            });
        }

        return HttpResponse::BadRequest().json(VerifyResponse {
            verified: false,
            blocked: false,
            message: "Invalid preimage format.".into(),
            remaining_seconds: None,
        });
    }

    // Rate limiting
    {
        let mut rl = config.verify_rate_limit.lock().unwrap();
        if let Some(last) = rl.get(&req.invoice_id) {
            if last.elapsed() < Duration::from_secs(5) {
                return HttpResponse::TooManyRequests().json(VerifyResponse {
                    verified: false,
                    blocked: false,
                    message: "Rate limit: wait a few seconds before retrying.".into(),
                    remaining_seconds: None,
                });
            }
        }
        rl.insert(req.invoice_id, std::time::Instant::now());
    }

    // Verify payment hash
    let preimage_bytes = match hex::decode(preimage) {
        Ok(bytes) => bytes,
        Err(_) => {
            let should_drop =
                invoice_service::increment_and_check_drop(&db.pool, req.invoice_id, attempts).await;

            if should_drop {
                return HttpResponse::Forbidden().json(VerifyResponse {
                    verified: false,
                    blocked: true,
                    message: "Too many failed attempts. Invoice has been invalidated.".into(),
                    remaining_seconds: None,
                });
            }

            return HttpResponse::BadRequest().json(VerifyResponse {
                verified: false,
                blocked: false,
                message: "Invalid preimage encoding.".into(),
                remaining_seconds: None,
            });
        }
    };

    let computed_hash = hex::encode(Sha256::digest(&preimage_bytes));
    let stored_hash: String = invoice_row.get("user_payment_hash");

    if computed_hash != stored_hash {
        let should_drop =
            invoice_service::increment_and_check_drop(&db.pool, req.invoice_id, attempts).await;

        if should_drop {
            return HttpResponse::Forbidden().json(VerifyResponse {
                verified: false,
                blocked: true,
                message: "Too many failed attempts. Invoice has been invalidated.".into(),
                remaining_seconds: None,
            });
        }

        return HttpResponse::Ok().json(VerifyResponse {
            verified: false,
            blocked: false,
            message: "Invalid preimage. Attempts remaining: check carefully.".into(),
            remaining_seconds: None,
        });
    }

    // Success - mark as paid
    let updated =
        sqlx::query("UPDATE invoices SET paid = TRUE, paid_at = CURRENT_TIMESTAMP WHERE id = $1")
            .bind(req.invoice_id)
            .execute(&db.pool)
            .await;

    match updated {
        Ok(_) => {
            println!("✅ Invoice {} verified and marked as paid", req.invoice_id);

            // Forward payment to lawyer in background
            let db_clone = db.pool.clone();
            let http_client = config.http_client.clone();
            let alby_client = config.alby_client.clone();
            let hub_url = config.alby_hub_url.clone();
            let hub_token = config.alby_hub_token.clone();
            let invoice_id = req.invoice_id;
            let lawyer_wallet: String = invoice_row.get("lawyer_wallet");
            let lawyer_amount: i32 = invoice_row.get("amount_forwarded_to_lawyer_sats");

            tokio::spawn(async move {
                match forward_payment_to_lawyer(
                    &http_client,
                    &alby_client,
                    &hub_url,
                    &hub_token,
                    &db_clone,
                    invoice_id,
                    &lawyer_wallet,
                    lawyer_amount,
                )
                .await
                {
                    Ok(_) => println!("✅ Payment successfully forwarded to lawyer"),
                    Err(e) => eprintln!("❌ Failed to forward payment: {}", e),
                }
            });

            HttpResponse::Ok().json(VerifyResponse {
                verified: true,
                blocked: false,
                message: "Payment verified, video conference booked successfully!".into(),
                remaining_seconds: None,
            })
        }
        Err(e) => {
            eprintln!("Failed to update invoice: {:?}", e);
            HttpResponse::InternalServerError().json(VerifyResponse {
                verified: false,
                blocked: false,
                message: "Failed to update invoice.".into(),
                remaining_seconds: None,
            })
        }
    }
}

// Helper functions

async fn forward_payment_to_lawyer(
    http_client: &reqwest::Client,
    alby_client: &reqwest::Client,
    hub_url: &str,
    hub_token: &str,
    db: &sqlx::PgPool,
    invoice_id: i32,
    lawyer_wallet: &str,
    amount_sats: i32,
) -> Result<(), String> {
    println!(
        "🔄 Forwarding {} sats to lawyer wallet: {}",
        amount_sats, lawyer_wallet
    );

    // Generate invoice for lawyer
    let endpoint = to_lnurl_endpoint(lawyer_wallet)
        .ok_or_else(|| "Invalid lawyer wallet address".to_string())?;

    let msats = amount_sats as i64 * 1000;

    let info = http_client
        .get(&endpoint)
        .send()
        .await
        .map_err(|e| format!("Failed to fetch lawyer LNURL: {}", e))?
        .json::<serde_json::Value>()
        .await
        .map_err(|_| "Invalid JSON from lawyer LNURL endpoint".to_string())?;

    let callback = info
        .get("callback")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing callback in lawyer LNURL".to_string())?;

    let cb_with_amount = format!(
        "{}{}amount={}",
        callback,
        if callback.contains('?') { "&" } else { "?" },
        msats
    );

    let inv_json = http_client
        .get(&cb_with_amount)
        .send()
        .await
        .map_err(|e| format!("Lawyer callback failed: {}", e))?
        .json::<serde_json::Value>()
        .await
        .map_err(|_| "Invalid invoice JSON from lawyer".to_string())?;

    let lawyer_invoice = inv_json
        .get("pr")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Lawyer LNURL callback did not return invoice".to_string())?
        .to_string();

    println!(
        "📝 Generated lawyer invoice for {} sats: {}...",
        amount_sats,
        &lawyer_invoice[..20]
    );

    // Extract lawyer payment hash
    let lawyer_payment_hash = Invoice::from_str(&lawyer_invoice)
        .ok()
        .map(|inv| hex::encode(inv.payment_hash().as_ref()))
        .unwrap_or_default();

    // Store lawyer invoice info
    sqlx::query("UPDATE invoices SET lawyer_invoice = $1, lawyer_payment_hash = $2 WHERE id = $3")
        .bind(&lawyer_invoice)
        .bind(&lawyer_payment_hash)
        .bind(invoice_id)
        .execute(db)
        .await
        .map_err(|e| format!("Failed to store lawyer invoice: {}", e))?;

    // Pay the lawyer invoice using Alby Hub
    match alby::pay_invoice(alby_client, hub_url, hub_token, &lawyer_invoice).await {
        Ok(preimage) => {
            println!(
                "✅ Successfully forwarded payment to lawyer. Preimage: {}...",
                &preimage[..16]
            );

            sqlx::query(
                "UPDATE invoices 
                 SET forwarded_to_lawyer = TRUE, forwarded_at = CURRENT_TIMESTAMP
                 WHERE id = $1",
            )
            .bind(invoice_id)
            .execute(db)
            .await
            .map_err(|e| format!("Failed to mark as forwarded: {}", e))?;

            Ok(())
        }
        Err(e) => {
            let error_msg = format!("Failed to pay lawyer invoice: {}", e);
            eprintln!("❌ {}", error_msg);

            sqlx::query("UPDATE invoices SET forward_error = $1 WHERE id = $2")
                .bind(&error_msg)
                .bind(invoice_id)
                .execute(db)
                .await
                .ok();

            Err(error_msg)
        }
    }
}

fn print_payment_breakdown(
    consultation_fee: i32,
    platform_fee: i32,
    total: i32,
    lawyer_amount: i32,
    fee_percentage: f64,
) {
    println!("💰 Payment breakdown:");
    println!(
        "   Consultation fee: {} sats (set by lawyer)",
        consultation_fee
    );
    println!(
        "   Platform fee ({}%): +{} sats",
        fee_percentage, platform_fee
    );
    println!("   ─────────────────────────────");
    println!("   Total user pays: {} sats", total);
    println!();
    println!("📤 Payment forwarding:");
    println!(
        "   Amount to lawyer: {} sats (full consultation fee)",
        lawyer_amount
    );
    println!(
        "   Platform keeps: {} sats ({}% fee)",
        platform_fee, fee_percentage
    );
}
