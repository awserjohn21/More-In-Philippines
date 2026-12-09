//! Lets a client pay a lawyer in Bitcoin over Lightning through the lawyer's own bridge.
//! If it fails, the bridge option is missing or greyed out, or no invoice appears to pay.
//! This runs when a client opens the payment screen, picks the bridge option, and polls for
//! the result; the screen then shows waiting, held, paid, expired or refunded.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use actix_web::http::StatusCode;
use actix_web::HttpResponse;
use serde_json::{json, Value};
use sqlx::Row;

use crate::config::Config;
use crate::database::Database;
use crate::handlers::btcpay_onchain::qr_svg;
use crate::services::bridge::{open_lawyer_bridge, BridgeError, BridgeInfo, LawyerBridge};
use crate::services::btcpay::{get_btcpay_onchain_payment, BtcPayOnchainPayment};

/// The options call runs on every payment-screen open; an offline bridge must not make each
/// one wait out the 5 s timeout, so failures are cached as well.
const INFO_TTL: Duration = Duration::from_secs(60);
/// The lawyer's XBT invoice must outlive the bridge's quote plus its ~10-min grace for held
/// payments (refund run: aborted 11 min after the quote), or a late settle would fail.
const XBT_INVOICE_EXPIRY_S: i64 = 1800;
/// A stored quote closer than this to expiry isn't handed out again. Quotes live only ~60 s
/// (L2 laptop bridge), so this must stay well under a minute or nothing is ever reused.
const REUSE_MIN_LEFT_S: i64 = 20;
/// A quote past its expiry still reads "waiting" this long, so a payment sent in its last
/// seconds is seen by the watcher (every few s) before the screen gives up.
const EXPIRED_GRACE_S: i64 = 10;

const OFFLINE_MSG: &str = "Lawyer's bridge is offline right now";
const RECV_DOWN_MSG: &str =
    "The lawyer's node didn't answer. Try another way to pay, or try again later.";

type CachedInfo = (Instant, Result<BridgeInfo, BridgeError>);

#[derive(Default)]
pub struct BridgeInfoCache(Mutex<HashMap<i64, CachedInfo>>);

impl BridgeInfoCache {
    fn get(&self, lawyer_id: i64) -> Option<Result<BridgeInfo, BridgeError>> {
        let map = self.0.lock().ok()?;
        map.get(&lawyer_id)
            .filter(|(at, _)| at.elapsed() < INFO_TTL)
            .map(|(_, info)| info.clone())
    }

    fn put(&self, lawyer_id: i64, info: Result<BridgeInfo, BridgeError>) {
        if let Ok(mut map) = self.0.lock() {
            map.insert(lawyer_id, (Instant::now(), info));
        }
    }
}

fn error(status: StatusCode, code: &str, msg: &str, details: Value) -> HttpResponse {
    HttpResponse::build(status).json(json!({"error": msg, "code": code, "details": details}))
}

/// Whether the screen may offer the bridge for this fee, and if not, why (code, text).
pub(crate) fn bridge_option(
    fee_sats: i64,
    info: &Result<BridgeInfo, BridgeError>,
) -> (bool, Option<(&'static str, String)>) {
    let info = match info {
        Ok(i) => i,
        Err(_) => return (false, Some(("BRIDGE_OFFLINE", OFFLINE_MSG.to_string()))),
    };
    if !info.open {
        let text = if info.refusal.trim().is_empty() {
            "Lawyer's bridge isn't taking payments right now".to_string()
        } else {
            info.refusal.clone()
        };
        return (false, Some(("BRIDGE_CLOSED", text)));
    }
    let fee_msat = (fee_sats.max(0) as u64).saturating_mul(1_000);
    if fee_msat < info.min_msat {
        return (
            false,
            Some((
                "FEE_TOO_LOW",
                "The consultation fee is below what the lawyer's bridge accepts".to_string(),
            )),
        );
    }
    if info.max_msat > 0 && fee_msat > info.max_msat {
        return (
            false,
            Some((
                "FEE_TOO_HIGH",
                "The consultation fee is above what the lawyer's bridge accepts".to_string(),
            )),
        );
    }
    (true, None)
}

struct Settings {
    enabled: bool,
    code_enc: Vec<u8>,
    recv_url: String,
    recv_fp: Option<String>,
    recv_mac_enc: Vec<u8>,
}

impl Settings {
    fn open(&self) -> Result<LawyerBridge, BridgeError> {
        let key = crate::encrypt::load_key().map_err(|_| BridgeError {
            code: "CRYPTO_DECRYPT_FAILED",
            message: "Could not read the lawyer's stored bridge settings.".into(),
            refusal: None,
        })?;
        open_lawyer_bridge(
            &key,
            &self.code_enc,
            &self.recv_url,
            self.recv_fp.as_deref(),
            &self.recv_mac_enc,
        )
    }
}

async fn load_settings(db: &Database, lawyer_id: i64) -> Result<Option<Settings>, sqlx::Error> {
    let row = sqlx::query(
        "SELECT enabled, bridge_code_enc, recv_node_url, recv_tls_cert_sha256, \
                recv_invoice_macaroon_enc \
         FROM lawyer_bridge_settings WHERE lawyer_id = $1",
    )
    .bind(lawyer_id as i32)
    .fetch_optional(&db.pool)
    .await?;
    Ok(row.map(|r| Settings {
        enabled: r.get("enabled"),
        code_enc: r.get("bridge_code_enc"),
        recv_url: r.get("recv_node_url"),
        recv_fp: r.get("recv_tls_cert_sha256"),
        recv_mac_enc: r.get("recv_invoice_macaroon_enc"),
    }))
}

async fn fee_sats(db: &Database, lawyer_id: i64) -> Result<Option<i64>, sqlx::Error> {
    sqlx::query_scalar::<_, i64>(
        "SELECT COALESCE(lp.consultation_fee_sats, 1000)::bigint FROM users u \
         LEFT JOIN lawyer_profiles lp ON lp.user_id = u.id \
         WHERE u.id = $1 AND u.role = 'lawyer'",
    )
    .bind(lawyer_id)
    .fetch_optional(&db.pool)
    .await
}

/// The `bridge` / `bridge_reason` part of `/onchain-options`. Switch off or not set up: no
/// reason, so the screen shows "not set up" like the other options.
pub async fn bridge_options_json(
    db: &Database,
    cache: &BridgeInfoCache,
    config: &Config,
    lawyer_id: i64,
) -> Value {
    let off = json!({"bridge": false, "bridge_reason": null, "bridge_reason_text": null});
    if !config.bridge_enabled {
        return off;
    }
    let (settings, fee) = match (
        load_settings(db, lawyer_id).await,
        fee_sats(db, lawyer_id).await,
    ) {
        (Ok(Some(s)), Ok(Some(fee))) if s.enabled => (s, fee),
        (Err(e), _) | (_, Err(e)) => {
            tracing::error!(error = %e, lawyer_id, "loading bridge settings failed");
            return off;
        }
        _ => return off,
    };
    let info = match cache.get(lawyer_id) {
        Some(info) => info,
        None => {
            let info = match settings.open() {
                Ok(b) => b.bridge.info().await,
                Err(e) => Err(e),
            };
            if let Err(e) = &info {
                tracing::warn!(
                    lawyer_id,
                    code = e.code,
                    "lawyer's bridge health check failed"
                );
            }
            if info.as_ref().is_ok_and(|i| i.open) {
                let _ = sqlx::query(
                    "UPDATE lawyer_bridge_settings SET last_health_check_at = now() \
                     WHERE lawyer_id = $1",
                )
                .bind(lawyer_id as i32)
                .execute(&db.pool)
                .await;
            }
            cache.put(lawyer_id, info.clone());
            info
        }
    };
    let (ok, reason) = bridge_option(fee, &info);
    json!({
        "bridge": ok,
        "bridge_reason": reason.as_ref().map(|(c, _)| *c),
        "bridge_reason_text": reason.map(|(_, t)| t),
    })
}

fn amounts(p: &BtcPayOnchainPayment) -> (i64, i64, i64) {
    let incoming = p.bridge_incoming_msat.unwrap_or(0);
    let outgoing = p.bridge_outgoing_msat.unwrap_or(0);
    let pay_sats = (incoming + 999) / 1000;
    let lawyer_sats = p.expected_amount_sats.unwrap_or(outgoing / 1000);
    (pay_sats, lawyer_sats, pay_sats - lawyer_sats)
}

fn generate_json(p: &BtcPayOnchainPayment) -> Value {
    let invoice = p.bridge_hold_invoice.as_deref().unwrap_or("");
    let (pay_sats, lawyer_sats, fee) = amounts(p);
    json!({
        "id": p.id,
        "mode": "bridge",
        "invoice": invoice,
        "qr_svg": qr_svg(&invoice.to_uppercase()),
        "amount_sats": pay_sats,
        "lawyer_receives_sats": lawyer_sats,
        "bridge_fee_sats": fee,
        "spread": p.bridge_spread,
        "cltv_delta": p.bridge_cltv_delta,
        "payment_hash": p.payment_hash,
        "expires_at": p.expires_at,
    })
}

/// Makes the lawyer's XBT invoice for one booking, gets a BTC hold invoice for it from the
/// lawyer's bridge and stores the row. A double-click or retry for the same slot gets the
/// same open quote back: each bridge code allows only two unpaid quotes.
pub async fn generate_bridge_payment(
    db: &Database,
    client_id: i64,
    lawyer_id: i64,
    slot_id: Option<i64>,
) -> HttpResponse {
    let db_error = |e: sqlx::Error| {
        tracing::error!(error = %e, lawyer_id, client_id, "bridge payment DB error");
        error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "DB_ERROR",
            "Database error",
            Value::Null,
        )
    };
    let fee = match fee_sats(db, lawyer_id).await {
        Ok(Some(f)) if f > 0 => f,
        Ok(Some(_)) => {
            return error(
                StatusCode::CONFLICT,
                "INVALID_FEE",
                "Lawyer consultation fee must be positive.",
                Value::Null,
            )
        }
        Ok(None) => {
            return error(
                StatusCode::NOT_FOUND,
                "NOT_FOUND",
                "Lawyer not found",
                Value::Null,
            )
        }
        Err(e) => return db_error(e),
    };
    let settings = match load_settings(db, lawyer_id).await {
        Ok(Some(s)) if s.enabled => s,
        Ok(_) => {
            return error(
                StatusCode::CONFLICT,
                "BRIDGE_NOT_CONFIGURED",
                "This lawyer hasn't set up a Bitcoin Lightning bridge.",
                Value::Null,
            )
        }
        Err(e) => return db_error(e),
    };

    let reusable = sqlx::query_scalar::<_, i32>(
        "SELECT id FROM btcpay_onchain_payments \
         WHERE client_id = $1 AND lawyer_id = $2 AND slot_id IS NOT DISTINCT FROM $3 \
           AND bridge_status = 'quoted' AND paid IS NOT TRUE \
           AND expires_at > now() + make_interval(secs => $4) \
         ORDER BY id DESC LIMIT 1",
    )
    .bind(client_id)
    .bind(lawyer_id as i32)
    .bind(slot_id)
    .bind(REUSE_MIN_LEFT_S as f64)
    .fetch_optional(&db.pool)
    .await;
    match reusable {
        Ok(Some(id)) => {
            if let Ok(Some(p)) = get_btcpay_onchain_payment(&db.pool, id).await {
                return HttpResponse::Ok().json(generate_json(&p));
            }
        }
        Ok(None) => {}
        Err(e) => return db_error(e),
    }

    let lb = match settings.open() {
        Ok(lb) => lb,
        Err(e) => {
            tracing::warn!(lawyer_id, code = e.code, "opening lawyer's bridge failed");
            let status = if e.code == "CRYPTO_DECRYPT_FAILED" {
                StatusCode::INTERNAL_SERVER_ERROR
            } else {
                StatusCode::CONFLICT
            };
            return error(status, e.code, &e.message, Value::Null);
        }
    };

    let memo = match slot_id {
        Some(id) => format!("MoreInLaw booking {id}"),
        None => "MoreInLaw booking".to_string(),
    };
    let (xbt_invoice, hash) = match lb.recv.add_invoice(fee, &memo, XBT_INVOICE_EXPIRY_S).await {
        Ok(x) => x,
        Err(e) => {
            tracing::warn!(
                lawyer_id,
                code = e.code,
                "lawyer's receiving node refused an invoice"
            );
            return error(StatusCode::CONFLICT, e.code, RECV_DOWN_MSG, Value::Null);
        }
    };

    let cancel = || async {
        if let Err(e) = lb.recv.cancel(&hash).await {
            tracing::warn!(
                lawyer_id,
                code = e.code,
                "could not cancel an unused XBT invoice"
            );
        }
    };

    let quote = match lb.bridge.quote(&xbt_invoice).await {
        Ok(q) => q,
        Err(e) => {
            cancel().await;
            let msg = if e.code == "BRIDGE_UNREACHABLE" {
                OFFLINE_MSG.to_string()
            } else {
                format!("The lawyer's bridge declined this payment: {}", e.message)
            };
            return error(
                StatusCode::CONFLICT,
                e.code,
                &msg,
                json!({"refusal_code": e.refusal}),
            );
        }
    };
    if quote.hash_hex != hash || quote.outgoing_msat != (fee as u64) * 1000 {
        tracing::error!(lawyer_id, "bridge quote doesn't match the lawyer's invoice");
        cancel().await;
        return error(
            StatusCode::CONFLICT,
            "BRIDGE_QUOTE_MISMATCH",
            "The lawyer's bridge offered a payment that doesn't match the booking.",
            Value::Null,
        );
    }
    let expires_at = chrono::DateTime::from_timestamp(quote.expires_at, 0)
        .unwrap_or_else(|| chrono::Utc::now() + chrono::Duration::minutes(10));

    // forwarded = TRUE: the client pays the lawyer's own bridge; the custodial forwarder must
    // never touch the row (the 145 CHECK enforces it too).
    let inserted = sqlx::query_scalar::<_, i32>(
        r#"
        INSERT INTO btcpay_onchain_payments
        (lawyer_id, client_id, btcpay_invoice_id, address, expected_amount_sats, slot_id,
         payment_hash, bridge_hold_invoice, bridge_xbt_invoice, bridge_incoming_msat,
         bridge_outgoing_msat, bridge_spread, bridge_cltv_delta, bridge_status,
         paid, forwarded, created_at, expires_at)
        VALUES ($1, $2, NULL, '', $3, $4, $5, $6, $7, $8, $9, $10::numeric, $11, 'quoted',
                FALSE, TRUE, CURRENT_TIMESTAMP, $12)
        RETURNING id
        "#,
    )
    .bind(lawyer_id as i32)
    .bind(client_id)
    .bind(fee)
    .bind(slot_id)
    .bind(&hash)
    .bind(&quote.hold_invoice)
    .bind(&xbt_invoice)
    .bind(quote.incoming_msat as i64)
    .bind(quote.outgoing_msat as i64)
    .bind(quote.spread)
    .bind(quote.cltv_delta as i32)
    .bind(expires_at)
    .fetch_one(&db.pool)
    .await;
    let id = match inserted {
        Ok(id) => id,
        Err(e) => {
            cancel().await;
            return db_error(e);
        }
    };
    match get_btcpay_onchain_payment(&db.pool, id).await {
        Ok(Some(p)) => HttpResponse::Ok().json(generate_json(&p)),
        Ok(None) => db_error(sqlx::Error::RowNotFound),
        Err(e) => db_error(e),
    }
}

/// `/check-onchain-payment` for a bridge row, from the database only (the watcher keeps it
/// current).
pub fn bridge_status_json(p: &BtcPayOnchainPayment, now: chrono::DateTime<chrono::Utc>) -> Value {
    let status = match p.bridge_status.as_deref().unwrap_or("quoted") {
        _ if p.paid => "settled",
        "quoted" if now > p.expires_at + chrono::Duration::seconds(EXPIRED_GRACE_S) => "expired",
        "quoted" => "waiting",
        "funded" => "funded",
        "paid" => "settled",
        "expired" => "expired",
        "refunded" => "refunded",
        _ => "failed",
    };
    let mut v = generate_json(p);
    let obj = v.as_object_mut().expect("generate_json returns an object");
    obj.remove("id");
    obj.insert("payment_id".into(), json!(p.id));
    obj.insert("paid".into(), json!(p.paid));
    obj.insert("status".into(), json!(status));
    obj.insert("expired".into(), json!(status == "expired"));
    obj.insert(
        "txid".into(),
        json!(if p.paid { p.payment_hash.clone() } else { None }),
    );
    obj.insert(
        "paid_via".into(),
        json!(if p.paid { Some("bridge") } else { None }),
    );
    obj.insert("amount_received_sats".into(), json!(p.amount_received_sats));
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(open: bool) -> BridgeInfo {
        BridgeInfo {
            open,
            refusal_code: if open { "" } else { "price_unavailable" }.into(),
            refusal: if open { "" } else { "no fresh price" }.into(),
            spread: 0.015,
            min_msat: 1_000_000,
            max_msat: 150_000_000,
        }
    }

    #[test]
    fn bridge_option_reasons() {
        assert_eq!(bridge_option(3_000, &Ok(info(true))), (true, None));
        assert!(bridge_option(1_000, &Ok(info(true))).0, "min is inclusive");
        assert_eq!(
            bridge_option(999, &Ok(info(true))).1.unwrap().0,
            "FEE_TOO_LOW"
        );
        assert_eq!(
            bridge_option(150_001, &Ok(info(true))).1.unwrap().0,
            "FEE_TOO_HIGH"
        );
        let closed = bridge_option(3_000, &Ok(info(false)));
        assert_eq!(closed.1.as_ref().unwrap().0, "BRIDGE_CLOSED");
        assert_eq!(closed.1.unwrap().1, "no fresh price");
        let offline = Err(BridgeError {
            code: "BRIDGE_UNREACHABLE",
            message: "x".into(),
            refusal: None,
        });
        assert_eq!(
            bridge_option(3_000, &offline).1.unwrap().0,
            "BRIDGE_OFFLINE"
        );
    }

    fn row(status: &str, paid: bool, expires_in_min: i64) -> BtcPayOnchainPayment {
        let now = chrono::Utc::now();
        BtcPayOnchainPayment {
            id: 5,
            lawyer_id: 7,
            client_id: Some(9),
            btcpay_invoice_id: String::new(),
            address: String::new(),
            txid: None,
            amount_received_sats: if paid { Some(3_000) } else { None },
            platform_fee_sats: None,
            lawyer_amount_sats: None,
            paid,
            forwarded: true,
            forward_txid: None,
            forward_error: None,
            forward_attempts: None,
            last_forward_attempt: None,
            created_at: now,
            paid_at: None,
            forwarded_at: None,
            expires_at: now + chrono::Duration::minutes(expires_in_min),
            watch_status: None,
            expected_amount_sats: Some(3_000),
            bolt12_invoice: None,
            payment_hash: Some("aa".repeat(32)),
            receipt_preimage: None,
            slot_id: Some(11),
            paid_via: None,
            bridge_hold_invoice: Some("lnbcrt30450n1example".into()),
            bridge_incoming_msat: Some(3_045_000),
            bridge_outgoing_msat: Some(3_000_000),
            bridge_spread: Some(0.015),
            bridge_cltv_delta: Some(938),
            bridge_status: Some(status.into()),
            settled_at: None,
        }
    }

    #[test]
    fn bridge_status_json_maps_each_status() {
        let now = chrono::Utc::now();
        let cases = [
            ("quoted", false, 10, "waiting"),
            ("quoted", false, -1, "expired"),
            ("funded", false, -1, "funded"),
            ("paid", true, -1, "settled"),
            ("expired", false, -1, "expired"),
            ("refunded", false, -1, "refunded"),
            ("failed", false, 10, "failed"),
        ];
        for (stored, paid, mins, want) in cases {
            let v = bridge_status_json(&row(stored, paid, mins), now);
            assert_eq!(v["status"], want, "{stored}");
            assert_eq!(v["mode"], "bridge");
            assert_eq!(
                v["paid_via"],
                if paid { json!("bridge") } else { Value::Null }
            );
        }
    }

    #[test]
    fn just_expired_quote_still_waits_for_the_watcher() {
        let now = chrono::Utc::now();
        let mut p = row("quoted", false, 0);
        p.expires_at = now - chrono::Duration::seconds(5);
        assert_eq!(bridge_status_json(&p, now)["status"], "waiting");
        p.expires_at = now - chrono::Duration::seconds(EXPIRED_GRACE_S + 1);
        assert_eq!(bridge_status_json(&p, now)["status"], "expired");
    }

    #[test]
    fn amounts_show_what_client_pays_and_lawyer_gets() {
        let v = generate_json(&row("quoted", false, 10));
        assert_eq!(v["amount_sats"], 3_045);
        assert_eq!(v["lawyer_receives_sats"], 3_000);
        assert_eq!(v["bridge_fee_sats"], 45);
        assert_eq!(v["mode"], "bridge");
    }
}
