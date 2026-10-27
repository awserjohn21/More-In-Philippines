// src/handlers/btcpay_onchain.rs  (replaces handlers/ldk_onchain.rs)
use actix_web::{get, post, web, HttpRequest, HttpResponse, Responder, ResponseError};
use qrcode::{render::svg, QrCode};
use serde_json::json;
use sqlx::Row;

use crate::database::Database;
use crate::encrypt;
use crate::services::btcpay::{
    create_btcpay_onchain_payment, get_btcpay_onchain_payment, update_btcpay_onchain_received,
    BtcPayClient, BtcPayOnchainPayment,
};

/// Build a BTCPay client for a lawyer's OWN store from their stored credentials.
///
/// On-chain booking invoices are now created directly on the lawyer's BTCPay instance
/// (URL + store ID + encrypted API key on the `users` row), so funds settle straight to
/// the lawyer — the platform never custodies or forwards them. This replaces the old
/// shared `config.btcpay_client()` for the on-chain flow.
///
/// Returns a ready-to-use client, or an `HttpResponse` the caller can return verbatim if
/// the lawyer hasn't configured on-chain payments or the key can't be decrypted.
pub(crate) async fn lawyer_btcpay_client(
    db: &Database,
    lawyer_id: i64,
) -> Result<BtcPayClient, HttpResponse> {
    let row = match sqlx::query(
        "SELECT lpm.btcpay_url, lpm.btcpay_store_id, lpm.btcpay_api_key_enc \
         FROM users u \
         LEFT JOIN lawyer_payment_methods lpm ON lpm.user_id = u.id \
         WHERE u.id = $1",
    )
    .bind(lawyer_id)
    .fetch_optional(&db.pool)
    .await
    {
        Ok(Some(r)) => r,
        Ok(None) => {
            return Err(HttpResponse::NotFound()
                .json(json!({"error": "Lawyer not found", "code": "NOT_FOUND"})));
        }
        Err(e) => {
            eprintln!("DB error loading BTCPay credentials: {}", e);
            return Err(HttpResponse::InternalServerError()
                .json(json!({"error": "Database error", "code": "DB_ERROR"})));
        }
    };

    let url: Option<String> = row.try_get("btcpay_url").ok().flatten();
    let store_id: Option<String> = row.try_get("btcpay_store_id").ok().flatten();
    let key_enc: Option<Vec<u8>> = row.try_get("btcpay_api_key_enc").ok().flatten();

    let (url, store_id, key_enc) = match (url, store_id, key_enc) {
        (Some(u), Some(s), Some(k))
            if !u.trim().is_empty() && !s.trim().is_empty() && !k.is_empty() =>
        {
            (u.trim().to_string(), s.trim().to_string(), k)
        }
        _ => {
            return Err(HttpResponse::BadRequest().json(json!({
                "error": "This lawyer hasn't set up on-chain payments yet (their BTCPay store isn't configured).",
                "code": "BTCPAY_NOT_CONFIGURED"
            })));
        }
    };

    if let Err(reason) = crate::services::btcpay::validate_public_http_url(&url).await {
        eprintln!(
            "Rejected lawyer BTCPay URL for lawyer {}: {}",
            lawyer_id, reason
        );
        return Err(HttpResponse::BadRequest().json(json!({
            "error": "This lawyer's BTCPay URL is not reachable or not allowed.",
            "code": "BTCPAY_URL_INVALID"
        })));
    }

    let enc_key = match encrypt::load_key() {
        Ok(k) => k,
        Err(e) => {
            eprintln!("BTCPay key load failed: {}", e);
            return Err(HttpResponse::InternalServerError().json(json!({
                "error": "Server is misconfigured for reading stored secrets.",
                "code": "CRYPTO_KEY_UNAVAILABLE"
            })));
        }
    };

    let api_key = match encrypt::decrypt_api_key(&enc_key, &key_enc) {
        Ok(k) => k,
        Err(e) => {
            eprintln!("BTCPay key decrypt failed: {}", e);
            return Err(HttpResponse::InternalServerError().json(json!({
                "error": "Could not read the lawyer's BTCPay credentials.",
                "code": "CRYPTO_DECRYPT_FAILED"
            })));
        }
    };

    Ok(BtcPayClient::new(url, api_key, store_id))
}

#[post("/generate-onchain-payment")]
pub async fn generate_onchain_payment(
    req: HttpRequest,
    db: web::Data<Database>,
    query: web::Json<serde_json::Value>,
) -> impl Responder {
    // PAYMENT_GATE
    if !crate::payments_gate::payments_enabled() {
        return crate::payments_gate::payments_disabled_response();
    }

    let claims = match crate::auth::check_auth_bearer(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
    let client_id = claims.user_id as i64;

    let lawyer_id = match query.get("lawyer_id").and_then(|v| v.as_i64()) {
        Some(id) if id > 0 => id,
        _ => return HttpResponse::BadRequest().json(json!({"error": "Invalid lawyer_id"})),
    };

    // Verify lawyer exists and grab the consultation fee. On-chain readiness is no longer
    // gated on onchain_address (dormant) — it's the lawyer's BTCPay store config, checked
    // when we build the per-lawyer client below.
    let row = match sqlx::query(
        "SELECT u.id, lp.consultation_fee_sats FROM users u \
         LEFT JOIN lawyer_profiles lp ON lp.user_id = u.id WHERE u.id = $1",
    )
    .bind(lawyer_id)
    .fetch_optional(&db.pool)
    .await
    {
        Ok(Some(r)) => r,
        Ok(None) => {
            return HttpResponse::NotFound()
                .json(json!({"error": "Lawyer not found", "code": "NOT_FOUND"}))
        }
        Err(e) => {
            eprintln!("DB error: {}", e);
            return HttpResponse::InternalServerError()
                .json(json!({"error": "Database error", "code": "DB_ERROR"}));
        }
    };

    let consultation_fee_sats: i32 = row.try_get("consultation_fee_sats").unwrap_or(1000);
    let return_url = query
        .get("return_url")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    // Invoice is created on the LAWYER'S OWN store — funds go directly to them.
    let btcpay = match lawyer_btcpay_client(&db, lawyer_id).await {
        Ok(client) => client,
        Err(resp) => return resp,
    };

    // BTCPay creates invoice + returns address in one flow
    let (btcpay_invoice_id, address, checkout_link) = match btcpay
        .create_onchain_invoice(consultation_fee_sats, return_url.as_deref())
        .await
    {
        Ok(result) => result,
        Err(e) => {
            eprintln!("❌ BTCPay invoice creation failed: {}", e);
            return HttpResponse::InternalServerError().json(json!({
                "error": format!("Failed to create payment address: {}", e),
                "code": "UPSTREAM_ERROR"
            }));
        }
    };

    let expires_at = chrono::Utc::now() + chrono::Duration::hours(24);

    let payment_id = match create_btcpay_onchain_payment(
        &db.pool,
        lawyer_id as i32,
        client_id,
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
                "error": "Failed to store payment",
                "code": "DB_ERROR"
            }));
        }
    };

    // The client renders this straight into the modal. It was never sent — the response
    // carried no `qr_svg` at all — so `paymentData.qr_svg` was always undefined and the
    // on-chain QR silently rendered nothing.
    //
    // BIP21 rather than a bare address, matching the Lightning path: a wallet scanning this
    // gets the amount too, instead of the payer typing it and getting it wrong.
    let amount_btc = consultation_fee_sats as f64 / 100_000_000.0;
    let uri = format!("bitcoin:{}?amount={:.8}", address, amount_btc);
    let qr_svg = QrCode::new(uri.as_bytes())
        .map(|c| c.render::<svg::Color>().min_dimensions(220, 220).build())
        .unwrap_or_default();

    HttpResponse::Ok().json(json!({
        "id": payment_id,
        "address": address,
        "qr_svg": qr_svg,
        "checkout_url": checkout_link,
        "message": "Complete your payment in the secure checkout.",
        "expires_at": expires_at,
    }))
}

#[get("/check-onchain-payment")]
pub async fn check_onchain_payment(
    req: HttpRequest,
    db: web::Data<Database>,
    query: web::Query<std::collections::HashMap<String, String>>,
) -> impl Responder {
    let claims = match crate::auth::check_auth_bearer(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
    let client_id = claims.user_id as i64;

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

    // client_id is None only for rows created before this column existed (migration
    // 046) — those age out within their 24h expiry window, so denying rather than
    // guessing ownership is the safe default.
    if payment.client_id != Some(client_id) {
        return HttpResponse::Forbidden().json(json!({
            "error": "You are not the owner of this payment.",
            "code": "NOT_OWNER"
        }));
    }

    let now = chrono::Utc::now();
    let expired = now > payment.expires_at;

    // The invoice lives on the LAWYER'S OWN store, so poll their instance (not the
    // platform's) using their stored credentials.
    let btcpay = match lawyer_btcpay_client(&db, payment.lawyer_id as i64).await {
        Ok(client) => client,
        Err(resp) => return resp,
    };

    match btcpay
        .check_onchain_invoice(&payment.btcpay_invoice_id)
        .await
    {
        Ok(status) => {
            // If we have a payment, update DB and calculate fees
            if let (Some(txid), Some(amount_sats)) = (&status.txid, status.amount_sats) {
                let platform_fee = 0i64;
                let lawyer_amount = amount_sats;

                // Update DB if new info
                let is_settled = status.is_settled;

                // `payment` was fetched by get_btcpay_onchain_payment BEFORE the update
                // below, so this is the PRIOR paid state. Capture it now: this handler is
                // polled by the client, so firing the notification on `is_settled` alone
                // would add a row on every poll after settlement. Fire only on the
                // not-paid -> paid edge (create_notification_once backstops the race where
                // two concurrent polls both observe was_paid = false).
                let was_paid = payment.paid;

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

                if !was_paid && is_settled && !expired {
                    // claims.sub is the CLIENT's npub here (the client polls this route),
                    // so unlike confirm_booking the lawyer's npub needs a lookup.
                    let lawyer_npub: Option<String> =
                        sqlx::query_scalar("SELECT npub FROM users WHERE id = $1")
                            .bind(payment.lawyer_id)
                            .fetch_optional(&db.pool)
                            .await
                            .unwrap_or(None);

                    let body = json!({
                        "lawyer_npub": lawyer_npub,
                        "amount_sats": amount_sats,
                        "txid": txid,
                    })
                    .to_string();

                    // Log-and-continue, NOT the main crate's rollback-on-failure contract:
                    // this handler reports payment status to a polling client and the
                    // payment has already settled on-chain. A failed notification insert
                    // must not turn a confirmed payment into a 500.
                    if let Err(e) = crate::services::notifications::create_notification_once(
                        &db.pool,
                        client_id as i32,
                        "onchain_success",
                        "Onchain payment success",
                        Some(&body),
                        payment.id as i64,
                    )
                    .await
                    {
                        eprintln!("failed to write onchain_success notification: {}", e);
                    }

                    // The lawyer's side of the same moment. A hire has no booking, so this is the
                    // only notice the lawyer gets; for a booking it adds the amount and txid that
                    // booking_created does not carry.
                    let lawyer_body = json!({
                        "client_npub": claims.sub,
                        "amount_sats": amount_sats,
                        "txid": txid,
                    })
                    .to_string();
                    if let Err(e) = crate::services::notifications::create_notification_once(
                        &db.pool,
                        payment.lawyer_id,
                        "payment_received",
                        "Payment received",
                        Some(&lawyer_body),
                        payment.id as i64,
                    )
                    .await
                    {
                        eprintln!("failed to write payment_received notification: {}", e);
                    }
                }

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
    req: HttpRequest,
    db: web::Data<Database>,
    query: web::Query<std::collections::HashMap<String, String>>,
) -> impl Responder {
    let claims = match crate::auth::check_auth_bearer(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
    let client_id = claims.user_id as i64;

    let lawyer_id: i32 = match query.get("lawyer_id").and_then(|v| v.parse().ok()) {
        Some(id) => id,
        None => return HttpResponse::BadRequest().json(json!({"error": "Missing lawyer_id"})),
    };

    // Scoped to the caller's OWN payments to this lawyer — previously this returned the
    // lawyer's 5 most recent payments from ANY client (address/amount/txid included),
    // a cross-client leak. See migration 046_btcpay_onchain_client_binding.sql.
    // `limit` was read from the query string by the caller and ignored here — the modal asks
    // for 1000 and always received 5. Clamped rather than trusted: this is client input.
    let limit: i64 = query
        .get("limit")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(5)
        .clamp(1, 1000);

    let payments = sqlx::query_as::<_, BtcPayOnchainPayment>(
        r#"
        SELECT id, lawyer_id, client_id, btcpay_invoice_id, address, txid,
               amount_received_sats, platform_fee_sats, lawyer_amount_sats,
               paid, forwarded, forward_txid, forward_error,
               forward_attempts, last_forward_attempt,
               created_at, paid_at, forwarded_at, expires_at
        FROM btcpay_onchain_payments
        WHERE lawyer_id = $1 AND client_id = $2
        ORDER BY created_at DESC
        LIMIT $3
        "#,
    )
    .bind(lawyer_id)
    .bind(client_id)
    .bind(limit)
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

/// Save-time connectivity probe for a lawyer's BTCPay store, called from Profile → Wallet.
///
/// Takes the credentials the lawyer just typed (the API key is only available client-side
/// at entry time, since it's write-only once stored) and test-calls their BTCPay store.
/// Always responds 200 with `{ reachable: bool, reason? }` — like `/probe-lnurl`, it warns
/// non-blockingly so a save is never blocked by a probe failure.
#[post("/probe-btcpay")]
pub async fn probe_btcpay(req: HttpRequest, body: web::Json<serde_json::Value>) -> impl Responder {
    if let Err(e) = crate::auth::check_auth_bearer(&req) {
        return e.error_response();
    }

    let url = body
        .get("btcpay_url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let store_id = body
        .get("btcpay_store_id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let api_key = body
        .get("btcpay_api_key")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    if url.is_empty() || store_id.is_empty() || api_key.is_empty() {
        return HttpResponse::Ok().json(json!({
            "reachable": false,
            "reason": "BTCPay URL, store ID, and API key are all required."
        }));
    }
    if let Err(reason) = crate::services::btcpay::validate_public_http_url(&url).await {
        return HttpResponse::Ok().json(json!({ "reachable": false, "reason": reason }));
    }

    let client = BtcPayClient::new(url, api_key, store_id);
    match client.test_connection().await {
        Ok(()) => HttpResponse::Ok().json(json!({ "reachable": true })),
        Err(reason) => HttpResponse::Ok().json(json!({ "reachable": false, "reason": reason })),
    }
}

/// `GET /client-payments` — every payment the CALLING CLIENT has made, both rails.
///
/// The Consultations page carried a "Payment History" section hardcoded to an empty array
/// with a TODO for an endpoint that was never built, so it could only ever say "None yet".
/// The data was there the whole time: `btcpay_onchain_payments` and `invoices` both carry
/// `client_id`, `lawyer_id`, an amount and timestamps.
///
/// Deliberately a new endpoint rather than relaxing `/user-onchain-payments`: that one is the
/// on-chain modal's poller, capped at 5 rows and scoped to one lawyer, and widening it would
/// change what the modal renders. This is also the only view that spans BOTH rails — an
/// on-chain-only history would silently omit every Lightning payment.
///
/// Scoped to `claims.user_id` with no client-supplied id anywhere, so there is no IDOR
/// surface — the same stance migration 046 established for the handler above after it was
/// found returning other clients' payments.
#[get("/client-payments")]
pub async fn get_client_payments(req: HttpRequest, db: web::Data<Database>) -> impl Responder {
    let claims = match crate::auth::check_auth_bearer(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
    let client_id = claims.user_id as i64;

    // `total_amount_sats` is `integer` where the on-chain column is `bigint`, so the cast is
    // what lets the two legs union at all. The lawyer's npub rides along so the page can name the
    // lawyer itself: it used to borrow names from the consultations it had loaded, and those are
    // now paged, so an older payment would have lost its lawyer's name.
    let rows = sqlx::query(
        r#"
        SELECT p.*, u.npub AS lawyer_npub
        FROM (
            SELECT 'onchain' AS rail, id, lawyer_id,
                   amount_received_sats AS amount_sats, paid, created_at, paid_at
            FROM btcpay_onchain_payments
            WHERE client_id = $1
            UNION ALL
            SELECT 'lightning' AS rail, id, lawyer_id,
                   total_amount_sats::bigint AS amount_sats, paid, created_at, paid_at
            FROM invoices
            WHERE client_id = $1
        ) p
        LEFT JOIN users u ON u.id = p.lawyer_id
        ORDER BY p.created_at DESC
        LIMIT 200
        "#,
    )
    .bind(client_id)
    .fetch_all(&db.pool)
    .await;

    match rows {
        Ok(rows) => {
            let payments: Vec<serde_json::Value> = rows
                .into_iter()
                .map(|r| {
                    let paid: bool = r.get("paid");
                    json!({
                        "id": format!("{}-{}", r.get::<&str, _>("rail"), r.get::<i32, _>("id")),
                        "rail": r.get::<&str, _>("rail"),
                        "lawyer_id": r.get::<i32, _>("lawyer_id"),
                        "lawyer_npub": r.get::<Option<String>, _>("lawyer_npub"),
                        "amount_sats": r.get::<i64, _>("amount_sats"),
                        "status": if paid { "paid" } else { "unpaid" },
                        "created_at": r.get::<chrono::DateTime<chrono::Utc>, _>("created_at"),
                        "paid_at": r.get::<Option<chrono::DateTime<chrono::Utc>>, _>("paid_at"),
                    })
                })
                .collect();
            HttpResponse::Ok().json(payments)
        }
        Err(e) => {
            eprintln!("DB error fetching client payments: {:?}", e);
            HttpResponse::InternalServerError()
                .json(json!({"error": "Failed to fetch payment history"}))
        }
    }
}
