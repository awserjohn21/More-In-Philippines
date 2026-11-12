//! Refund minting and verification for cancelled paid bookings.
//!
//! A `refund_requests` row is opened by the main backend (`services::refunds` in
//! `src-rust/src`) when a paid booking is cancelled by either party. The platform never
//! held custody of the original payment (Lightning settles directly to the lawyer's
//! wallet; on-chain is forwarded within ~60s), so a refund is lawyer-paid and
//! platform-brokered: this module mints a BOLT11 against the CLIENT's own lightning
//! address for the lawyer to pay from their own wallet, then verifies settlement the same
//! three ways the booking-payment flow already does (LUD-21 verify, NIP-57 zap receipt,
//! preimage self-report) — reusing `services::btcpay`/`services::nip57` rather than a
//! parallel implementation.
//!
//! Only payments made through the old Lightning invoice flow are refunded here. A payment
//! made on-chain or over XBTPay Lightning (`source_onchain_payment_id`) is refunded by hand:
//! the client pastes a destination, the lawyer pays it and says it was sent in the main
//! backend's `/db_api/refund/{id}/*` routes, so `mint` refuses those rows with REFUND_WRONG_RAIL and
//! `check` just reports their stored status. A lawyer would report "Refund says wrong rail"
//! when their modal still tries to mint for such a booking.
//!
//! Only the lawyer who owns the underlying booking may call these -- checked against
//! `refund_requests.lawyer_id`, not just "any authenticated user".

use actix_web::{get, post, web, HttpRequest, HttpResponse, Responder, ResponseError};
use lightning_invoice::Invoice;
use qrcode::{render::svg, QrCode};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use sqlx::Row;
use std::str::FromStr;

use crate::config::Config;
use crate::database::Database;
use crate::services::btcpay as btcpay_service;
use crate::services::nip57;

async fn require_owning_lawyer(
    db: &Database,
    refund_id: i64,
    lawyer_id: i32,
) -> Result<RefundRow, HttpResponse> {
    let row = sqlx::query_as!(
        RefundRow,
        "SELECT id, slot_id, lawyer_id, client_id, destination_lnaddr, amount_sats, status,
                refund_bolt11, refund_payment_hash, verify_url, verification_method,
                nip57_zapper_pubkey, source_onchain_payment_id
         FROM refund_requests WHERE id = $1",
        refund_id
    )
    .fetch_optional(&db.pool)
    .await
    .map_err(|e| {
        HttpResponse::InternalServerError()
            .json(json!({"error": e.to_string(), "code": "DB_ERROR"}))
    })?
    .ok_or_else(|| {
        HttpResponse::NotFound().json(json!({"error": "Refund not found", "code": "NOT_FOUND"}))
    })?;

    if row.lawyer_id != Some(lawyer_id as i64) {
        return Err(HttpResponse::Forbidden().json(json!({
            "error": "This refund does not belong to you",
            "code": "FORBIDDEN"
        })));
    }

    Ok(row)
}

struct RefundRow {
    id: i64,
    slot_id: i64,
    lawyer_id: Option<i64>,
    client_id: Option<i64>,
    destination_lnaddr: Option<String>,
    amount_sats: i64,
    status: String,
    refund_bolt11: Option<String>,
    refund_payment_hash: Option<String>,
    verify_url: Option<String>,
    verification_method: Option<String>,
    nip57_zapper_pubkey: Option<String>,
    source_onchain_payment_id: Option<i32>,
}

impl RefundRow {
    /// Refunded by hand through the main backend, never minted here.
    fn is_relayed(&self) -> bool {
        self.source_onchain_payment_id.is_some()
    }
}

fn wrong_rail() -> HttpResponse {
    HttpResponse::UnprocessableEntity().json(json!({
        "error": "This refund is paid by hand; the lawyer marks it as sent instead of minting an invoice",
        "code": "REFUND_WRONG_RAIL"
    }))
}

/// Same inline QR render the booking-invoice flow uses (`handlers::invoice`), so the
/// refund modal can reuse the frontend's existing `qr_svg` rendering path verbatim.
fn qr_svg_for(payload: &str) -> String {
    QrCode::new(payload.as_bytes())
        .map(|c| c.render::<svg::Color>().min_dimensions(220, 220).build())
        .unwrap_or_default()
}

/// Tells the client their refund landed. Best-effort by design: a notification failure
/// must never undo a settlement that already happened on-chain/on-Lightning, so this
/// logs and returns rather than propagating. `refund_settled` is a bare literal here for
/// the same reason `onchain_success` is -- the main crate's `NotifType` enum isn't
/// importable from this workspace member.
async fn notify_client_refund_settled(db: &Database, row: &RefundRow, lawyer_npub: &str) {
    let Some(client_id) = row.client_id else {
        return;
    };
    let body = json!({ "lawyer_npub": lawyer_npub, "amount_sats": row.amount_sats }).to_string();
    if let Err(e) = crate::services::notifications::create_notification_once(
        &db.pool,
        client_id as i32,
        "refund_settled",
        "Refund sent",
        Some(&body),
        row.id,
    )
    .await
    {
        eprintln!("failed to write refund_settled notification: {}", e);
    }
}

/// POST /refund/{refund_id}/mint — mints (or returns the already-minted) BOLT11 the
/// lawyer should pay to refund the client. Idempotent: calling it again after a mint just
/// returns the same invoice rather than minting a second one.
#[post("/refund/{refund_id}/mint")]
pub async fn mint_refund(
    req: HttpRequest,
    db: web::Data<Database>,
    config: web::Data<Config>,
    path: web::Path<i64>,
) -> impl Responder {
    let claims = match crate::auth::check_auth_bearer(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
    let refund_id = path.into_inner();

    let row = match require_owning_lawyer(&db, refund_id, claims.user_id).await {
        Ok(r) => r,
        Err(resp) => return resp,
    };

    if row.status == "settled" {
        return HttpResponse::Ok().json(json!({"status": "settled"}));
    }
    if row.is_relayed() {
        return wrong_rail();
    }

    if let Some(bolt11) = &row.refund_bolt11 {
        // Already minted -- return the same invoice rather than minting a duplicate.
        return HttpResponse::Ok().json(json!({
            "bolt11": bolt11,
            "qr_svg": qr_svg_for(bolt11),
            "verify_url": row.verify_url,
            "verification_method": row.verification_method,
            "status": row.status,
            "slot_id": row.slot_id,
            "amount_sats": row.amount_sats,
            "destination_lnaddr": row.destination_lnaddr,
        }));
    }

    let Some(lnaddr) = row.destination_lnaddr.clone() else {
        return HttpResponse::UnprocessableEntity().json(json!({
            "error": "The client has not set a lightning address yet",
            "code": "REFUND_NO_DESTINATION"
        }));
    };

    let amount_sats = row.amount_sats.clamp(1, i32::MAX as i64) as i32;

    // NIP-57 zap tier: resolve the CLIENT's hex pubkey (this invoice is paid by the
    // lawyer TO the client, so the zap recipient is the client) — mirrors how
    // `handlers::invoice::generate_invoice` resolves the lawyer's pubkey for the
    // booking-payment direction. A failure here just means the zap tier is
    // unavailable for this refund, not a hard error.
    let client_npub: Option<String> = match row.client_id {
        Some(client_id) => sqlx::query("SELECT npub FROM users WHERE id = $1")
            .bind(client_id)
            .fetch_optional(&db.pool)
            .await
            .ok()
            .flatten()
            .and_then(|r| r.try_get::<Option<String>, _>("npub").ok().flatten()),
        None => None,
    };
    let client_pubkey_hex: Option<String> = client_npub
        .as_deref()
        .filter(|n| !n.trim().is_empty())
        .and_then(|n| nip57::npub_to_hex(n).ok());
    let zap_recipient = client_pubkey_hex
        .as_deref()
        .map(|hex| (&config.nostr_zapper_keys, hex));

    let inv = match btcpay_service::lnurl_request_invoice(
        &config.http_client,
        &lnaddr,
        amount_sats,
        zap_recipient,
    )
    .await
    {
        Ok(inv) => inv,
        Err(e) => {
            return HttpResponse::BadGateway().json(json!({
                "error": format!("Could not mint a refund invoice on the client's wallet: {e}"),
                "code": "REFUND_MINT_FAILED"
            }));
        }
    };

    let payment_hash = match Invoice::from_str(&inv.pr) {
        Ok(parsed) => parsed.payment_hash().to_string(),
        Err(_) => String::new(),
    };

    let (verification_method, zapper_pubkey): (&str, Option<String>) = if inv.verify.is_some() {
        ("lud21", None)
    } else if inv.nip57.allows_nostr {
        ("nip57", inv.nip57.nostr_pubkey.clone())
    } else {
        ("preimage", None)
    };

    if let Err(e) = sqlx::query!(
        "UPDATE refund_requests
         SET refund_bolt11 = $1, refund_payment_hash = $2, verify_url = $3,
             verification_method = $4, nip57_zapper_pubkey = $5, status = 'awaiting_payment',
             updated_at = now()
         WHERE id = $6",
        inv.pr,
        payment_hash,
        inv.verify,
        verification_method,
        zapper_pubkey,
        row.id
    )
    .execute(&db.pool)
    .await
    {
        return HttpResponse::InternalServerError()
            .json(json!({"error": e.to_string(), "code": "DB_ERROR"}));
    }

    HttpResponse::Ok().json(json!({
        "bolt11": inv.pr,
        "qr_svg": qr_svg_for(&inv.pr),
        "verify_url": inv.verify,
        "verification_method": verification_method,
        "status": "awaiting_payment",
        "slot_id": row.slot_id,
        "amount_sats": row.amount_sats,
        "destination_lnaddr": lnaddr,
    }))
}

/// GET /refund/{refund_id}/check — polls settlement. LUD-21/NIP-57 tiers check
/// automatically; the preimage tier always reports unsettled here (see
/// `confirm_preimage` for that tier's confirmation path).
#[get("/refund/{refund_id}/check")]
pub async fn check_refund(
    req: HttpRequest,
    db: web::Data<Database>,
    config: web::Data<Config>,
    path: web::Path<i64>,
) -> impl Responder {
    let claims = match crate::auth::check_auth_bearer(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
    let refund_id = path.into_inner();

    let row = match require_owning_lawyer(&db, refund_id, claims.user_id).await {
        Ok(r) => r,
        Err(resp) => return resp,
    };

    if row.status == "settled" || row.is_relayed() {
        return HttpResponse::Ok().json(json!({"status": row.status}));
    }

    let settled = match row.verification_method.as_deref() {
        Some("lud21") => match &row.verify_url {
            Some(url) => btcpay_service::check_lnurl_verify(&config.http_client, url)
                .await
                .unwrap_or(false),
            None => false,
        },
        Some("nip57") => {
            let Some(zapper_pubkey) = row.nip57_zapper_pubkey.clone() else {
                return HttpResponse::Ok().json(json!({"status": row.status}));
            };
            let relays: Vec<String> = nip57::DEFAULT_RELAYS
                .iter()
                .map(|r| r.to_string())
                .collect();
            let since = (chrono::Utc::now() - chrono::Duration::hours(2)).timestamp() as u64;
            match nip57::find_zap_receipt(&relays, &zapper_pubkey, since).await {
                Ok(receipts) => receipts.iter().any(|r| {
                    nip57::verify_zap_receipt(
                        r,
                        &zapper_pubkey,
                        row.refund_payment_hash.as_deref().unwrap_or(""),
                    )
                    .is_ok()
                }),
                Err(_) => false,
            }
        }
        _ => false,
    };

    if settled {
        let _ = sqlx::query!(
            "UPDATE refund_requests SET status = 'settled', settled_at = now(), updated_at = now() WHERE id = $1",
            row.id
        )
        .execute(&db.pool)
        .await;
        notify_client_refund_settled(&db, &row, &claims.sub).await;
        return HttpResponse::Ok().json(json!({"status": "settled"}));
    }

    HttpResponse::Ok().json(json!({"status": row.status}))
}

#[derive(Deserialize)]
pub struct ConfirmPreimageRequest {
    pub preimage: String,
}

/// POST /refund/{refund_id}/confirm-preimage — the universal fallback tier. The lawyer's
/// wallet returns a preimage on payment; SHA-256(preimage) must equal the payment hash of
/// the BOLT11 minted in `mint_refund`, which is a real cryptographic check since we
/// minted that invoice ourselves. Mirrors `invoice::confirm_manual_payment`'s comparison.
#[post("/refund/{refund_id}/confirm-preimage")]
pub async fn confirm_preimage(
    req: HttpRequest,
    db: web::Data<Database>,
    path: web::Path<i64>,
    body: web::Json<ConfirmPreimageRequest>,
) -> impl Responder {
    let claims = match crate::auth::check_auth_bearer(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
    let refund_id = path.into_inner();

    let row = match require_owning_lawyer(&db, refund_id, claims.user_id).await {
        Ok(r) => r,
        Err(resp) => return resp,
    };

    if row.status == "settled" {
        return HttpResponse::Ok().json(json!({"status": "settled"}));
    }

    let Some(expected_hash) = row.refund_payment_hash.clone() else {
        return HttpResponse::UnprocessableEntity().json(json!({
            "error": "No refund invoice has been minted yet",
            "code": "REFUND_NOT_MINTED"
        }));
    };

    let preimage_bytes = match hex::decode(body.preimage.trim()) {
        Ok(b) if b.len() == 32 => b,
        _ => {
            return HttpResponse::BadRequest().json(json!({
                "error": "preimage must be 32 bytes of hex",
                "code": "INVALID_PREIMAGE"
            }));
        }
    };

    let computed_hash = hex::encode(Sha256::digest(&preimage_bytes));
    if computed_hash != expected_hash {
        return HttpResponse::UnprocessableEntity().json(json!({
            "error": "Preimage does not match the refund invoice",
            "code": "PREIMAGE_MISMATCH"
        }));
    }

    if let Err(e) = sqlx::query!(
        "UPDATE refund_requests SET status = 'settled', settled_at = now(), updated_at = now() WHERE id = $1",
        row.id
    )
    .execute(&db.pool)
    .await
    {
        return HttpResponse::InternalServerError()
            .json(json!({"error": e.to_string(), "code": "DB_ERROR"}));
    }

    notify_client_refund_settled(&db, &row, &claims.sub).await;

    HttpResponse::Ok().json(json!({"status": "settled"}))
}
