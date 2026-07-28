// src/handlers/invoice.rs

use actix_web::{get, web, HttpResponse, Responder};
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
            match wallet.map(|w| w.trim().to_string()).filter(|w| !w.is_empty()) {
                Some(w) => (w, fee),
                None => return HttpResponse::UnprocessableEntity().json(json!({
                    "error": "This lawyer hasn't set up Lightning payments yet.",
                    "code": "LAWYER_NO_LIGHTNING_CONTACT"
                })),
            }
        }
        Err(_) => return HttpResponse::NotFound().json(json!({"error": "Lawyer not found", "code": "LAWYER_NOT_FOUND"})),
    };

    // Rate limiting (unchanged)
    let cooldown = Duration::from_secs(30);
    {
        let mut cooldown_map = config.wallet_cooldown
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

    let platform_fee_sats = 0;
    let amount_forwarded_to_lawyer_sats = consultation_fee_sats;
    let total_amount_sats = consultation_fee_sats;

    //CHANGES: SQL Query inserts first before generating qr
    // Store invoice — same schema, no changes needed
    let row = sqlx::query(
        "INSERT INTO invoices (
            lawyer_id, lawyer_wallet, platform_wallet, user_invoice, user_payment_hash,
            consultation_fee_sats, platform_fee_sats, amount_forwarded_to_lawyer_sats,
            total_amount_sats, paid, forwarded_to_lawyer
        )
        VALUES ($1, $2, $3, '', '', $4, $5, $6, $7, FALSE, FALSE)
        RETURNING id, created_at",
    )
    .bind(lawyer_id as i32)
    .bind(&lawyer_wallet)
    .bind(&config.platform_wallet)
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

    // Try DIRECT (non-custodial) first: mint the BOLT11 on the LAWYER's own wallet via
    // LNURL and, if it supports LUD-21 `verify`, let the client pay it directly. Money
    // settles straight to the lawyer — no platform hop, no forwarding.
    let direct = btcpay_service::lnurl_request_invoice(
        &config.http_client,
        &lawyer_wallet,
        total_amount_sats,
    )
    .await;

    let (bolt11, checkout_link) = match direct {
        Ok(inv) if inv.verify.is_some() => {
            let verify_url = inv.verify.unwrap();
            // DIRECT: persist the lawyer's invoice + verify URL. Mark forwarded_to_lawyer
            // TRUE so the custodial forwarder never touches this row (nothing to forward),
            // and leave user_payment_hash empty (confirmation keys on verify_url, not BTCPay).
            sqlx::query(
                "UPDATE invoices
                 SET lawyer_invoice = $1, verify_url = $2, user_payment_hash = '',
                     forwarded_to_lawyer = TRUE
                 WHERE id = $3",
            )
            .bind(&inv.pr)
            .bind(&verify_url)
            .bind(invoice_id)
            .execute(&db.pool)
            .await
            .ok();

            (inv.pr, String::new())
        }
        other => {
            // FALLBACK (custodial): the lawyer's wallet is unreachable or lacks LUD-21
            // `verify`, so a direct payment can't be confirmed non-custodially. Mint on the
            // platform BTCPay store and forward after settlement (pre-existing behavior).
            match &other {
                Err(e) => println!(
                    "↩️  Direct LNURL unavailable ({}) — falling back to custodial BTCPay for invoice {}",
                    e, invoice_id
                ),
                Ok(_) => println!(
                    "↩️  Lawyer wallet has no LUD-21 verify — falling back to custodial BTCPay for invoice {}",
                    invoice_id
                ),
            }

            let btcpay = config.btcpay_client();
            let (btcpay_invoice_id, checkout_link, bolt11) = match btcpay.create_lightning_invoice(
                total_amount_sats,
                &format!("Consultation with lawyer ID {}", lawyer_id),
                300, //5 minutes
                query.return_url.as_deref(),
            ).await {
                Ok(result) => result,
                Err(e) => {
                    sqlx::query("DELETE FROM invoices WHERE id = $1")
                        .bind(invoice_id).execute(&db.pool).await.ok();
                    return HttpResponse::InternalServerError().json(json!({
                        "error": format!("Failed to generate invoice: {}", e),
                        "code": "UPSTREAM_ERROR"
                    }));
                }
            };

            // Store the BTCPay invoice id (the polling key) in user_payment_hash; checkout link in user_invoice.
            sqlx::query("UPDATE invoices SET user_payment_hash = $1, user_invoice = $2 WHERE id = $3")
                .bind(&btcpay_invoice_id).bind(&checkout_link).bind(invoice_id)
                .execute(&db.pool).await.ok();

            (bolt11, checkout_link)
        }
    };

    let qr_svg = if bolt11.is_empty() {
        String::new()
    } else {
        QrCode::new(bolt11.as_bytes())
            .map(|c| c.render::<svg::Color>().min_dimensions(220, 220).build())
            .unwrap_or_default()
    };

    HttpResponse::Ok().json(InvoiceResponse {
        id: invoice_id,
        checkout_url: checkout_link,
        bolt11,
        qr_svg,
        wallet: lawyer_wallet,
        message: "Invoice generated (expires in 5 minutes)".to_string(),
        consultation_fee_sats,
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
                        user_payment_hash, amount_forwarded_to_lawyer_sats, verify_url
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
                let verify_url: Option<String> = row.get("verify_url");

                // DIRECT (non-custodial) invoice: the client paid a BOLT11 minted by the
                // lawyer's own wallet. Confirm by polling the lawyer's LUD-21 verify URL —
                // there is no platform invoice to poll and nothing to forward.
                if let Some(verify_url) = verify_url {
                    if already_paid {
                        return HttpResponse::Ok().json(json!({ "paid": true, "expired": false }));
                    }
                    return match btcpay_service::check_lnurl_verify(&config.http_client, &verify_url).await {
                        Ok(true) => {
                            sqlx::query(
                                "UPDATE invoices SET paid = TRUE, paid_at = CURRENT_TIMESTAMP
                                 WHERE id = $1 AND paid = FALSE",
                            )
                            .bind(query.invoice_id)
                            .execute(&db.pool)
                            .await
                            .ok();
                            HttpResponse::Ok().json(json!({ "paid": true, "expired": false }))
                        }
                        Ok(false) => HttpResponse::Ok().json(json!({
                            "paid": false,
                            "expired": false,
                            "remaining_seconds": remaining_seconds,
                            "message": "Waiting for payment..."
                        })),
                        Err(e) => {
                            eprintln!("LUD-21 verify check error: {}", e);
                            HttpResponse::Ok().json(json!({
                                "paid": false,
                                "expired": false,
                                "remaining_seconds": remaining_seconds,
                                "message": "Waiting for payment..."
                            }))
                        }
                    };
                }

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
                        Ok(status) if matches!(status.status.as_str(), "Settled" | "Processing") => {
                        // Payment confirmed by BTCPay — mark paid and forward in background
                        let update = sqlx::query(
                            "UPDATE invoices SET paid = TRUE, paid_at = CURRENT_TIMESTAMP 
                             WHERE id = $1 AND paid = FALSE RETURNING id"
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
                                    btcpay_url, btcpay_key, btcpay_store
                                );
                                match btcpay_service::forward_lightning_to_lawyer(
                                    &btcpay,
                                    &http_client,
                                    &db_clone,
                                    invoice_id,
                                    &wallet,
                                    lawyer_amount,
                                ).await {
                                    Ok(_) => println!("✅ Lightning forwarded for invoice {}", invoice_id),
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

/// PROBE LNURL — save-time check for the lawyer's wallet.
///
/// Resolves a lud16 / LNURL / raw-URL address and mints a throwaway invoice to learn
/// (a) whether it resolves at all, and (b) whether the callback response carries a
/// LUD-21 `verify` URL (required for direct non-custodial confirmation). The minted
/// probe invoice is never paid and simply expires. Used by Profile → Wallet to warn a
/// lawyer, non-blockingly, when their address will fall back to custodial payments.
#[get("/probe-lnurl")]
pub async fn probe_lnurl(
    config: web::Data<Config>,
    query: web::Query<std::collections::HashMap<String, String>>,
) -> impl Responder {
    let address = query
        .get("address")
        .map(|s| s.trim().to_string())
        .unwrap_or_default();

    if address.is_empty() {
        return HttpResponse::BadRequest().json(json!({
            "error": "Missing 'address' parameter",
            "code": "MISSING_ADDRESS"
        }));
    }

    // Probe amount: the caller's consultation fee when supplied, else a small default.
    let amount_sats: i32 = query
        .get("amount_sats")
        .and_then(|v| v.parse().ok())
        .filter(|a| *a > 0)
        .unwrap_or(1000);

    match btcpay_service::lnurl_request_invoice(&config.http_client, &address, amount_sats).await {
        Ok(inv) => HttpResponse::Ok().json(json!({
            "resolves": true,
            "reachable": true,
            "supports_verify": inv.verify.is_some(),
        })),
        Err(e) => {
            // Distinguish "couldn't reach the address" (metadata fetch failed) from
            // "reached it, but it can't mint an invoice" (callback failed — e.g. the
            // lawyer's Lightning node is down/unsynced). Callback-stage errors are the
            // ones whose text mentions the callback; everything else is a metadata/reach
            // failure. This lets the UI give an actionable message instead of a blanket
            // "couldn't be reached".
            let reached = e.contains("callback");
            let node_cant_mint = e.contains("could not generate invoice") || e.contains("(500)");

            let reason = if node_cant_mint {
                "Your Lightning address resolved, but its Lightning node couldn't create an invoice. \
                 Check that the node is connected and fully synced in BTCPay."
            } else if reached {
                "Your Lightning address resolved, but a test invoice couldn't be created."
            } else {
                "Your Lightning address couldn't be reached — double-check it."
            };

            HttpResponse::Ok().json(json!({
                "resolves": false,
                "reachable": reached,
                "supports_verify": false,
                "reason": reason,
                // Raw upstream error, for logs/debugging — not meant for end users.
                "detail": e,
            }))
        }
    }
}