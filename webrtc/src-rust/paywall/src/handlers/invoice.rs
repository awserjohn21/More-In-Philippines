// src/handlers/invoice.rs

use actix_web::{get, web, HttpResponse, Responder};
use qrcode::{render::svg, QrCode};
use serde_json::json;
use sqlx::Row;
use std::time::Duration;

use lightning_invoice::Invoice;
use std::str::FromStr;
use crate::config::Config;
use crate::database::Database;
use crate::handlers::btcpay_onchain::lawyer_btcpay_client;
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

    let (bolt11, checkout_link, payment_method, address, lightning_payment_hash) = match direct {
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

            (inv.pr, String::new(), "lud21_direct".to_string(), String::new(), String::new())
        }
        Ok(inv) => {
            // The lawyer's own wallet resolved and minted a real BOLT11, but it doesn't
            // support LUD-21 `verify`. Before falling back to the client self-report
            // manual-confirm tier (unreliable — many popular custodial wallets, e.g.
            // Wallet of Satoshi, never expose a payment preimage to the payer's UI at
            // all), try TIER 2 first: a Lightning invoice minted on the lawyer's OWN
            // BTCPay store. That's still auto-confirmed via check-payment polling, no
            // preimage or manual action needed from the client — strictly more reliable
            // than manual confirm, so it's attempted first even though it was
            // historically labeled "tier 2".
            let tier2_lightning = match lawyer_btcpay_client(&db, lawyer_id).await {
                Ok(btcpay) => btcpay
                    .create_lightning_invoice(
                        total_amount_sats,
                        &format!("Consultation with lawyer ID {}", lawyer_id),
                        300, //5 minutes
                        query.return_url.as_deref(),
                    )
                    .await
                    .ok(),
                Err(_) => None,
            };

            match tier2_lightning {
                Some((btcpay_invoice_id, checkout_link, bolt11)) => {
                    println!(
                        "↩️  Lawyer wallet has no LUD-21 verify — falling back to lawyer's own BTCPay Lightning for invoice {}",
                        invoice_id
                    );

                    // Same reuse pattern as the "LNURL unreachable" tier 2 below: store
                    // the BTCPay invoice id (the polling key) in user_payment_hash,
                    // checkout link in user_invoice, and the BOLT11 in lawyer_invoice.
                    sqlx::query(
                        "UPDATE invoices
                         SET user_payment_hash = $1, user_invoice = $2, lawyer_invoice = $3,
                             forwarded_to_lawyer = TRUE
                         WHERE id = $4",
                    )
                    .bind(&btcpay_invoice_id)
                    .bind(&checkout_link)
                    .bind(&bolt11)
                    .bind(invoice_id)
                    .execute(&db.pool)
                    .await
                    .ok();

                    (bolt11, checkout_link, "lawyer_btcpay_lightning_fallback".to_string(), String::new(), String::new())
                }
                None => {
                    // TIER 1.5 (still non-custodial, manually confirmed): the lawyer has
                    // no BTCPay store either, so fall back to the LNURL-minted BOLT11 we
                    // already have. Parse it to extract its real cryptographic
                    // payment_hash so confirm_manual_payment can later verify a
                    // submitted preimage against it, instead of trusting invoice_id
                    // alone. Stored in the previously-unused lawyer_payment_hash column
                    // (pairs naturally with lawyer_invoice, the BOLT11 string itself) —
                    // not user_payment_hash, which stays the existing
                    // tier-discriminator/BTCPay-ID field.
                    let lightning_payment_hash: Option<String> = match Invoice::from_str(&inv.pr) {
                        Ok(parsed) => Some(parsed.payment_hash().to_string()),
                        Err(e) => {
                            eprintln!(
                                "⚠️  Failed to parse BOLT11 for invoice {} — manual confirm will be unavailable: {:?}",
                                invoice_id, e
                            );
                            None
                        }
                    };
                    println!(
                        "↩️  Lawyer wallet has no LUD-21 verify and no BTCPay store — falling back to manual self-report for invoice {}",
                        invoice_id
                    );

                    sqlx::query(
                        "UPDATE invoices
                         SET lawyer_invoice = $1, user_payment_hash = '',
                             forwarded_to_lawyer = TRUE, lawyer_payment_hash = $2
                         WHERE id = $3",
                    )
                    .bind(&inv.pr)
                    .bind(&lightning_payment_hash)
                    .bind(invoice_id)
                    .execute(&db.pool)
                    .await
                    .ok();

                    let hash_for_response = lightning_payment_hash.clone().unwrap_or_default();
                    (inv.pr, String::new(), "lud16_manual_confirm".to_string(), String::new(), hash_for_response)
                }
            }
        }
        Err(e) => {
            // The lawyer's own wallet couldn't even mint an invoice (unreachable, node
            // down, etc.) — no BOLT11 to hand the client at all. Never fall back to the
            // PLATFORM's own BTCPay store — try the LAWYER'S OWN BTCPay store instead,
            // Lightning first (tier 2), then on-chain (tier 3) if their store has no
            // Lightning node configured. Funds settle straight to the lawyer either way.
            println!(
                "↩️  Direct LNURL unavailable ({}) — falling back to lawyer's own BTCPay for invoice {}",
                e, invoice_id
            );

            let btcpay = match lawyer_btcpay_client(&db, lawyer_id).await {
                Ok(client) => client,
                Err(resp) => {
                    sqlx::query("DELETE FROM invoices WHERE id = $1")
                        .bind(invoice_id).execute(&db.pool).await.ok();
                    return resp;
                }
            };

            // TIER 2: Lightning invoice minted on the lawyer's OWN BTCPay store (requires
            // their store to have a connected Lightning node).
            let lightning_result = btcpay.create_lightning_invoice(
                total_amount_sats,
                &format!("Consultation with lawyer ID {}", lawyer_id),
                300, //5 minutes
                query.return_url.as_deref(),
            ).await;

            match lightning_result {
                Ok((btcpay_invoice_id, checkout_link, bolt11)) => {
                    // Store the BTCPay invoice id (the polling key) in user_payment_hash,
                    // checkout link in user_invoice, and the BOLT11 in lawyer_invoice.
                    // forwarded_to_lawyer = TRUE — this settles directly on the lawyer's
                    // own store, so there's nothing for the platform to forward.
                    sqlx::query(
                        "UPDATE invoices
                         SET user_payment_hash = $1, user_invoice = $2, lawyer_invoice = $3,
                             forwarded_to_lawyer = TRUE
                         WHERE id = $4",
                    )
                    .bind(&btcpay_invoice_id)
                    .bind(&checkout_link)
                    .bind(&bolt11)
                    .bind(invoice_id)
                    .execute(&db.pool)
                    .await
                    .ok();

                    (bolt11, checkout_link, "lawyer_btcpay_lightning_fallback".to_string(), String::new(), String::new())
                }
                Err(e2) => {
                    println!(
                        "↩️  Lawyer's BTCPay store has no Lightning support ({}) — falling back to on-chain for invoice {}",
                        e2, invoice_id
                    );

                    // TIER 3: on-chain invoice on the lawyer's OWN BTCPay store.
                    let (btcpay_invoice_id, onchain_address, checkout_link) = match btcpay
                        .create_onchain_invoice(total_amount_sats, query.return_url.as_deref())
                        .await
                    {
                        Ok(result) => result,
                        Err(e3) => {
                            sqlx::query("DELETE FROM invoices WHERE id = $1")
                                .bind(invoice_id).execute(&db.pool).await.ok();
                            return HttpResponse::InternalServerError().json(json!({
                                "error": format!("Failed to generate invoice: {}", e3),
                                "code": "UPSTREAM_ERROR"
                            }));
                        }
                    };

                    // Same reuse pattern as tier 2, just with the on-chain address instead
                    // of a BOLT11 in lawyer_invoice (no BOLT11 exists on this path).
                    sqlx::query(
                        "UPDATE invoices
                         SET user_payment_hash = $1, user_invoice = $2, lawyer_invoice = $3,
                             forwarded_to_lawyer = TRUE
                         WHERE id = $4",
                    )
                    .bind(&btcpay_invoice_id)
                    .bind(&checkout_link)
                    .bind(&onchain_address)
                    .bind(invoice_id)
                    .execute(&db.pool)
                    .await
                    .ok();

                    (String::new(), checkout_link, "lawyer_onchain_fallback".to_string(), onchain_address, String::new())
                }
            }
        }
    };

    let qr_svg = if !bolt11.is_empty() {
        QrCode::new(bolt11.as_bytes())
            .map(|c| c.render::<svg::Color>().min_dimensions(220, 220).build())
            .unwrap_or_default()
    } else if !address.is_empty() {
        let amount_btc = total_amount_sats as f64 / 100_000_000.0;
        let uri = format!("bitcoin:{}?amount={:.8}", address, amount_btc);
        QrCode::new(uri.as_bytes())
            .map(|c| c.render::<svg::Color>().min_dimensions(220, 220).build())
            .unwrap_or_default()
    } else {
        String::new()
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
        payment_method,
        address,
        lightning_payment_hash,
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
                        user_payment_hash, amount_forwarded_to_lawyer_sats, verify_url,
                        lawyer_id, lawyer_invoice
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
                // Repurposed for every non-verify fallback tier (manual-confirm BOLT11,
                // or lawyer's-own-BTCPay Lightning/on-chain) to hold that invoice's BOLT11
                // or address. Only ever set together with verify_url = NULL, so this alone
                // distinguishes it from the LUD-21 direct path (verify_url handled above).
                // Whether it's further pollable via BTCPay is told apart below by
                // user_payment_hash: empty means no BTCPay invoice exists (manual-confirm
                // tier — same convention the LUD-21 direct path already uses), non-empty
                // means it's a real BTCPay invoice ID on the lawyer's own store.
                let lawyer_btcpay_detail: Option<String> = row.get("lawyer_invoice");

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

                // TIER 1.5 (manual self-report): the lawyer's own wallet minted a real
                // BOLT11 but has no LUD-21 verify and no BTCPay invoice exists for it
                // (user_payment_hash empty, same convention as the LUD-21 direct path) —
                // there is nothing here the server can poll. The client confirms via
                // /confirm-manual-payment; until then, just report waiting.
                let payment_hash: String = row.get("user_payment_hash");
                if lawyer_btcpay_detail.is_some() && payment_hash.is_empty() {
                    if already_paid {
                        return HttpResponse::Ok().json(json!({
                            "paid": true,
                            "forwarded": true,
                            "meeting_link": format!("https://meet.jit.si/session-{}", query.invoice_id)
                        }));
                    }
                    return HttpResponse::Ok().json(json!({
                        "paid": false,
                        "expired": false,
                        "remaining_seconds": remaining_seconds,
                        "message": "Waiting for you to confirm payment..."
                    }));
                }

                // LAWYER'S OWN BTCPAY FALLBACK (tier 2 Lightning or tier 3 on-chain — never
                // the platform's store): the lawyer's LNURL wallet lacked LUD-21 verify, so
                // this invoice was minted directly on the lawyer's own BTCPay instance.
                // forwarded_to_lawyer is already TRUE (nothing to forward), so once paid the
                // generic "already_paid && forwarded" branch below returns the meeting link —
                // poll here only while still unpaid. BTCPay's basic invoice-status endpoint
                // reports Settled/Processing regardless of whether the underlying payment
                // method was Lightning or on-chain, so one check covers both tiers.
                if let Some(detail) = lawyer_btcpay_detail {
                    if !already_paid {
                        let fallback_lawyer_id: i32 = row.get("lawyer_id");

                        let btcpay = match lawyer_btcpay_client(&db, fallback_lawyer_id as i64).await {
                            Ok(client) => client,
                            Err(resp) => return resp,
                        };

                        return match btcpay.check_lightning_invoice(&payment_hash).await {
                            Ok(status) if matches!(status.status.as_str(), "Settled" | "Processing") => {
                                sqlx::query(
                                    "UPDATE invoices SET paid = TRUE, paid_at = CURRENT_TIMESTAMP
                                     WHERE id = $1 AND paid = FALSE",
                                )
                                .bind(query.invoice_id)
                                .execute(&db.pool)
                                .await
                                .ok();
                                HttpResponse::Ok().json(json!({
                                    "paid": true,
                                    "forwarded": true,
                                    "meeting_link": format!("https://meet.jit.si/session-{}", query.invoice_id)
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
                            Ok(_) => HttpResponse::Ok().json(json!({
                                "paid": false,
                                "expired": false,
                                "remaining_seconds": remaining_seconds,
                                "message": format!("Waiting for payment to {}...", detail)
                            })),
                            Err(e) => {
                                eprintln!("Lawyer's own BTCPay check error: {}", e);
                                HttpResponse::Ok().json(json!({
                                    "paid": false,
                                    "expired": false,
                                    "remaining_seconds": remaining_seconds,
                                    "message": "Waiting for payment..."
                                }))
                            }
                        };
                    }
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

                // Not yet paid — poll BTCPay to check (legacy platform-custodial rows only;
                // payment_hash was already fetched above)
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

/// CONFIRM MANUAL PAYMENT — the client self-reports having paid a tier-1.5 invoice (the
/// lawyer's own wallet resolved a real BOLT11 but doesn't support LUD-21 `verify`, so there
/// is no verify URL and no BTCPay invoice for the server to poll). This is a trust-based
/// claim, not a cryptographic proof: the lawyer can still check their own wallet's payment
/// history afterward and cancel the booking if the claim turns out to be false.
///
/// Only usable on rows actually in that state (verify_url NULL, lawyer_invoice set,
/// user_payment_hash empty) — anything else has either a real confirmation path already
/// (LUD-21 verify, or a lawyer's-own-BTCPay invoice) or hasn't reached this tier at all.
#[get("/confirm-manual-payment")]
pub async fn confirm_manual_payment(
    db: web::Data<Database>,
    query: web::Query<ConfirmManualPaymentQuery>,
) -> impl Responder {
    let row = sqlx::query(
        "SELECT paid, verify_url, lawyer_invoice, user_payment_hash, lawyer_payment_hash
         FROM invoices WHERE id = $1",
    )
    .bind(query.invoice_id)
    .fetch_optional(&db.pool)
    .await;

    match row {
        Ok(Some(row)) => {
            let already_paid: bool = row.get("paid");
            let verify_url: Option<String> = row.get("verify_url");
            let lawyer_invoice: Option<String> = row.get("lawyer_invoice");
            let payment_hash_discriminator: String = row.get("user_payment_hash");
            let lightning_payment_hash: Option<String> = row.get("lawyer_payment_hash");

            let is_manual_confirm_tier =
                verify_url.is_none() && lawyer_invoice.is_some() && payment_hash_discriminator.is_empty();

            if !is_manual_confirm_tier {
                return HttpResponse::BadRequest().json(json!({
                    "error": "This invoice isn't awaiting manual confirmation.",
                    "code": "NOT_MANUAL_CONFIRM"
                }));
            }

            let expected_hash = match lightning_payment_hash {
                Some(h) if !h.is_empty() => h,
                _ => {
                    return HttpResponse::UnprocessableEntity().json(json!({
                        "error": "This invoice cannot be confirmed automatically. Please contact support.",
                        "code": "NO_PAYMENT_HASH_ON_RECORD"
                    }));
                }
            };

            let preimage_bytes = match hex::decode(query.preimage.trim()) {
                Ok(b) if b.len() == 32 => b,
                Ok(_) => {
                    return HttpResponse::BadRequest().json(json!({
                        "error": "Invalid preimage: must be 32 bytes (64 hex chars).",
                        "code": "INVALID_PREIMAGE_LENGTH"
                    }));
                }
                Err(_) => {
                    return HttpResponse::BadRequest().json(json!({
                        "error": "Invalid preimage: must be a hex string.",
                        "code": "INVALID_PREIMAGE_ENCODING"
                    }));
                }
            };

            use sha2::{Digest, Sha256};
            let computed_hash = hex::encode(Sha256::digest(&preimage_bytes));

            if computed_hash != expected_hash {
                return HttpResponse::Forbidden().json(json!({
                    "error": "Preimage does not match this invoice's payment hash.",
                    "code": "PREIMAGE_MISMATCH"
                }));
            }

            if !already_paid {
                sqlx::query(
                    "UPDATE invoices SET paid = TRUE, paid_at = CURRENT_TIMESTAMP
                     WHERE id = $1 AND paid = FALSE",
                )
                .bind(query.invoice_id)
                .execute(&db.pool)
                .await
                .ok();
            }

            HttpResponse::Ok().json(json!({
                "paid": true,
                "forwarded": true,
                "meeting_link": format!("https://meet.jit.si/session-{}", query.invoice_id)
            }))
        }
        Ok(None) => HttpResponse::NotFound().json(json!({
            "error": "Invoice not found",
            "code": "INVOICE_NOT_FOUND"
        })),
        Err(e) => {
            eprintln!("DB error confirming manual payment: {}", e);
            HttpResponse::InternalServerError().json(json!({"error": "Database error"}))
        }
    }
}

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