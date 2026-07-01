// src/handlers/split_payment.rs
//
// Two-invoice split payment:
//   - Attorney invoice: BOLT11 fetched from the lawyer's own LNURL endpoint.
//     The client pays it directly to the lawyer — the platform never holds it.
//   - Platform fee invoice: a BTCPay invoice for the platform's % fee only.
//
// Meeting link release rule:
//   release_ok = platform_paid && (attorney_paid OR lawyer wallet has no LUD-21 verify)
// When the lawyer's wallet exposes a LUD-21 `verify` URL we wait for the attorney
// payment to be verified too; otherwise we fall back to releasing on the platform fee.

use actix_web::{get, web, HttpResponse, Responder};
use qrcode::{render::svg, QrCode};
use serde_json::json;
use sqlx::Row;

use crate::config::Config;
use crate::database::Database;
use crate::models::{
    CheckSplitPaymentQuery, CheckSplitPaymentResponse, SplitPaymentQuery, SplitPaymentResponse,
};
use crate::services::btcpay as btcpay_service;

#[get("/generate-split-payment")]
pub async fn generate_split_payment(
    config: web::Data<Config>,
    db: web::Data<Database>,
    query: web::Query<SplitPaymentQuery>,
) -> impl Responder {
    let lawyer_id = query.lawyer_id;

    // 1. Fetch lawyer details
    let lawyer_row = sqlx::query(
        "SELECT lightning_contact, consultation_fee_sats FROM users WHERE id = $1",
    )
    .bind(lawyer_id)
    .fetch_optional(&db.pool)
    .await;

    let (lawyer_wallet, consultation_fee_sats) = match lawyer_row {
        Ok(Some(row)) => {
            let wallet: String = row.try_get::<Option<String>, _>("lightning_contact")
            .ok()
            .flatten()
            .unwrap_or_default()
            .trim()
            .to_string();
            let fee: i32 = row.try_get("consultation_fee_sats").unwrap_or(1000);
            (wallet, fee)
        }
        Ok(None) => return HttpResponse::NotFound().json(json!({"error": "Lawyer not found"})),
        Err(e) => {
            eprintln!("DB error fetching lawyer {}: {:?}", lawyer_id, e);
            return HttpResponse::InternalServerError().json(json!({"error": "Database error"}));
        }
    };

    if lawyer_wallet.is_empty() {
        return HttpResponse::BadRequest().json(json!({
            "error": "Lawyer has no Lightning wallet configured"
        }));
    }

    // 2. Calculate platform fee
    let platform_fee_sats =
        ((consultation_fee_sats as f64) * (config.platform_fee_percentage / 100.0)).ceil() as i32;

    // 3. Fetch attorney BOLT11 directly from lawyer's LNURL (client pays this to the lawyer)
    let lnurl_result = match btcpay_service::fetch_lnurl_invoice(
        &config.http_client,
        &lawyer_wallet,
        consultation_fee_sats,
    )
    .await
    {
        Ok(r) => r,
        Err(e) => {
            return HttpResponse::BadGateway().json(json!({
                "error": format!("Could not reach lawyer's Lightning wallet: {}", e)
            }))
        }
    };

    let attorney_bolt11 = lnurl_result.bolt11;
    let attorney_verify_url = lnurl_result.verify_url;

    // 4. Create platform fee invoice via BTCPay
    let btcpay = config.btcpay_client();
    let (platform_bolt11, platform_payment_hash) = match btcpay
        .create_lightning_invoice(
            platform_fee_sats,
            &format!(
                "MIL - Online platform fee ({}% of {} sats)",
                config.platform_fee_percentage, consultation_fee_sats
            ),
            300,
        )
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return HttpResponse::InternalServerError().json(json!({
                "error": format!("Failed to create platform invoice: {}", e)
            }))
        }
    };

    // 5. Store session (attorney_payment_hash left NULL — attorney leg tracked via verify URL)
    let row = sqlx::query(
        r#"
        INSERT INTO split_payment_sessions (
            lawyer_id, attorney_invoice, attorney_wallet,
            attorney_fee_sats, attorney_verify_url,
            platform_invoice, platform_payment_hash, platform_fee_sats,
            expires_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
                CURRENT_TIMESTAMP + INTERVAL '5 minutes')
        RETURNING id, expires_at
        "#,
    )
    .bind(lawyer_id)
    .bind(&attorney_bolt11)
    .bind(&lawyer_wallet)
    .bind(consultation_fee_sats)
    .bind(&attorney_verify_url)
    .bind(&platform_bolt11)
    .bind(&platform_payment_hash)
    .bind(platform_fee_sats)
    .fetch_one(&db.pool)
    .await;

    let row = match row {
        Ok(r) => r,
        Err(e) => {
            eprintln!("Failed to store split payment session: {:?}", e);
            return HttpResponse::InternalServerError()
                .json(json!({"error": "Failed to store session"}));
        }
    };

    let session_id: i32 = row.get("id");
    let expires_at: chrono::NaiveDateTime = row.get("expires_at");

    // 6. Generate QR SVGs
    let attorney_qr = QrCode::new(attorney_bolt11.as_bytes())
        .map(|c| c.render::<svg::Color>().min_dimensions(240, 240).build())
        .unwrap_or_default();

    let platform_qr = QrCode::new(platform_bolt11.as_bytes())
        .map(|c| c.render::<svg::Color>().min_dimensions(240, 240).build())
        .unwrap_or_default();

    println!(
        "📝 Generated split payment session {} (lawyer {}, verify={})",
        session_id,
        lawyer_id,
        attorney_verify_url.is_some()
    );

    HttpResponse::Ok().json(SplitPaymentResponse {
        session_id,
        attorney_invoice: attorney_bolt11,
        attorney_fee_sats: consultation_fee_sats,
        attorney_qr,
        attorney_verify: attorney_verify_url.is_some(),
        platform_invoice: platform_bolt11,
        platform_fee_sats,
        platform_qr,
        expires_at: expires_at.format("%Y-%m-%dT%H:%M:%S").to_string(),
    })
}

#[get("/check-split-payment")]
pub async fn check_split_payment(
    config: web::Data<Config>,
    db: web::Data<Database>,
    query: web::Query<CheckSplitPaymentQuery>,
) -> impl Responder {
    let session_id = query.session_id;

    // 1. Fetch session
    let row = sqlx::query(
        r#"
        SELECT attorney_verify_url, attorney_paid, platform_paid,
               meeting_link_released, attorney_confirmed, attorney_declined,
               platform_payment_hash,
               EXTRACT(EPOCH FROM (expires_at - CURRENT_TIMESTAMP))::BIGINT AS expires_in_secs
        FROM split_payment_sessions
        WHERE id = $1
        "#,
    )
    .bind(session_id)
    .fetch_optional(&db.pool)
    .await;

    let row = match row {
        Ok(Some(r)) => r,
        Ok(None) => return HttpResponse::NotFound().json(json!({"error": "Session not found"})),
        Err(e) => {
            eprintln!("DB error in check-split-payment: {:?}", e);
            return HttpResponse::InternalServerError().json(json!({"error": "Database error"}));
        }
    };

    let expires_in_secs: i64 = row.try_get("expires_in_secs").unwrap_or(0);
    let mut platform_paid: bool = row.get("platform_paid");
    let meeting_released: bool = row.get("meeting_link_released");
    let mut attorney_paid: bool = row.get("attorney_paid");
    let attorney_confirmed: bool = row.get("attorney_confirmed");
    let attorney_declined: bool = row.get("attorney_declined");
    let verify_url: Option<String> = row.get("attorney_verify_url");
    let has_verify = verify_url.is_some();

    // Helper to shape the response consistently.
    let respond = |platform_paid: bool,
                   attorney_paid: bool,
                   payment_complete: bool,
                   declined: bool,
                   expired: bool,
                   meeting_link: Option<String>| {
        HttpResponse::Ok().json(CheckSplitPaymentResponse {
            platform_paid,
            attorney_paid: if has_verify { Some(attorney_paid) } else { None },
            payment_complete,
            declined,
            expired,
            meeting_link,
            expires_in_secs: Some(expires_in_secs.max(0)),
        })
    };

    // 2. Attorney declined — terminal state, no link.
    if attorney_declined {
        return respond(platform_paid, attorney_paid, true, true, false, None);
    }

    // 3. Already released (attorney previously confirmed).
    if meeting_released {
        return respond(
            true,
            attorney_paid,
            true,
            false,
            false,
            Some(format!("https://meet.jit.si/session-{}", session_id)),
        );
    }

    // 4. Expired and platform fee never paid.
    if expires_in_secs <= 0 && !platform_paid {
        return respond(false, false, false, false, true, None);
    }

    // 5. Check attorney payment via LUD-21 verify URL (only when supported).
    if !attorney_paid {
        if let Some(ref url) = verify_url {
            if let Ok(resp) = config.http_client.get(url).send().await {
                if let Ok(body) = resp.json::<serde_json::Value>().await {
                    if body.get("settled").and_then(|v| v.as_bool()).unwrap_or(false) {
                        attorney_paid = true;
                        sqlx::query(
                            "UPDATE split_payment_sessions SET attorney_paid = TRUE WHERE id = $1",
                        )
                        .bind(session_id)
                        .execute(&db.pool)
                        .await
                        .ok();
                    }
                }
            }
        }
    }

    // 6. Check platform invoice via BTCPay (only if not already marked paid).
    if !platform_paid {
        let platform_payment_hash: String = row.get("platform_payment_hash");
        let btcpay = config.btcpay_client();
        match btcpay.check_lightning_invoice(&platform_payment_hash).await {
            Ok(status) if status.status == "Paid" => {
                platform_paid = true;
                sqlx::query(
                    r#"UPDATE split_payment_sessions
                       SET platform_paid = TRUE, platform_paid_at = CURRENT_TIMESTAMP
                       WHERE id = $1 AND platform_paid = FALSE"#,
                )
                .bind(session_id)
                .execute(&db.pool)
                .await
                .ok();
            }
            Ok(status) if status.status == "Expired" => {
                return respond(false, attorney_paid, false, false, true, None);
            }
            _ => {}
        }
    }

    // 7. Payment is complete when both legs are settled. The booking can now be
    //    created (awaiting attorney confirmation) — but the meeting link is
    //    withheld until the attorney explicitly confirms.
    let payment_complete = platform_paid && (!has_verify || attorney_paid);
    let release_ok = payment_complete && attorney_confirmed;

    if release_ok {
        sqlx::query(
            "UPDATE split_payment_sessions SET meeting_link_released = TRUE WHERE id = $1 AND meeting_link_released = FALSE",
        )
        .bind(session_id)
        .execute(&db.pool)
        .await
        .ok();
    }

    respond(
        platform_paid,
        attorney_paid,
        payment_complete,
        false,
        false,
        if release_ok {
            Some(format!("https://meet.jit.si/session-{}", session_id))
        } else {
            None
        },
    )
}
