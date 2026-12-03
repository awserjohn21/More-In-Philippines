//! Checks a lawyer's reusable Lightning offer and handles offer-based consultation payments.
//! If these endpoints fail, a lawyer cannot verify their offer or a client cannot confirm payment.
//! This runs when a lawyer tests or saves an offer in Profile Wallet, or when a client pays
//! an offer and submits their receipt.

use std::time::Instant;

use actix_web::{post, web, HttpRequest, HttpResponse, Responder, ResponseError};
use serde_json::{json, Value};

use crate::services::ln_node::{
    check_invoice, offer_problem, Bolt12Error, DecodedOffer, LnNodeClient,
};

const EMPTY_OFFER_MSG: &str =
    "This offer isn't valid. Copy it again with your dashboard's copy button.";

fn shorten_node_id(id: &str) -> String {
    if id.len() > 12 {
        format!("{}…{}", &id[..8], &id[id.len() - 4..])
    } else {
        id.to_string()
    }
}

/// Formats the Wallet tab's probe response for both success and expected offer/node failures.
pub(crate) fn probe_answer(result: Result<(DecodedOffer, u128), Bolt12Error>) -> Value {
    match result {
        Ok((decoded, millis)) => {
            let node_id = decoded.issuer_id_hex.as_deref().map(shorten_node_id);
            json!({
                "ok": true,
                "description": decoded.description,
                "any_amount": decoded.amount_msat == 0,
                "node_id": node_id,
                "millis": millis as u64,
            })
        }
        Err(err) => json!({
            "ok": false,
            "code": err.code,
            "reason": err.message,
        }),
    }
}

/// Verifies a lawyer's Lightning offer by decoding it and fetching a throwaway 1-sat test invoice.
/// If this fails, the Wallet tab shows why the offer or node cannot be reached. This runs when
/// the lawyer clicks Test offer or saves a new offer in Profile Wallet.
#[post("/probe-bolt12-offer")]
pub async fn probe_bolt12_offer(
    req: HttpRequest,
    ln_node: web::Data<Option<LnNodeClient>>,
    body: web::Json<Value>,
) -> impl Responder {
    if let Err(e) = crate::auth::check_auth_bearer(&req) {
        return e.error_response();
    }
    if !crate::payments_gate::payments_enabled() {
        return crate::payments_gate::payments_disabled_response();
    }

    let Some(client) = ln_node.get_ref().as_ref() else {
        return HttpResponse::ServiceUnavailable().json(json!({
            "error": "Lightning offers are not enabled on this server.",
            "code": "BOLT12_OFF",
            "details": null,
        }));
    };

    let offer = body
        .get("offer")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if offer.is_empty() {
        return HttpResponse::Ok().json(probe_answer(Err(Bolt12Error {
            code: "BOLT12_INVALID_OFFER",
            message: EMPTY_OFFER_MSG.to_string(),
        })));
    }

    let decoded = match client.decode_offer(offer).await {
        Ok(d) => d,
        Err(err) => return HttpResponse::Ok().json(probe_answer(Err(err))),
    };

    if let Some(problem) = offer_problem(&decoded, offer) {
        return HttpResponse::Ok().json(probe_answer(Err(problem)));
    }

    // Fetch a 1-sat invoice (1,000 msat) and leave it unpaid to expire.
    // This proves the lawyer's node is reachable and rejects non-canonical offers that decode accepts.
    let started = Instant::now();
    let inv = match client
        .fetch_invoice(offer, 1_000, "MoreInLaw offer test")
        .await
    {
        Ok(inv) => inv,
        Err(err) => return HttpResponse::Ok().json(probe_answer(Err(err))),
    };
    let millis = started.elapsed().as_millis();

    if let Err(err) = check_invoice(&inv, 1) {
        return HttpResponse::Ok().json(probe_answer(Err(err)));
    }

    HttpResponse::Ok().json(probe_answer(Ok((decoded, millis))))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::ln_node::{Bolt12Error, DecodedOffer};

    #[test]
    fn probe_answer_ok_shape() {
        let node_id = format!("032a5a40{}6a22", "ab".repeat(27));
        assert_eq!(node_id.len(), 66);
        let offer = DecodedOffer {
            kind: "offer".to_string(),
            for_this_chain: true,
            offer_id_hex: "11".repeat(32),
            canonical: "lno1abc".to_string(),
            description: "MoreInLaw consultations".to_string(),
            amount_msat: 0,
            issuer_id_hex: Some(node_id),
        };
        let ans = probe_answer(Ok((offer, 1120)));
        assert_eq!(ans["ok"], true);
        assert_eq!(ans["description"], "MoreInLaw consultations");
        assert_eq!(ans["any_amount"], true);
        assert_eq!(ans["node_id"], "032a5a40…6a22");
        assert_eq!(ans["millis"], 1120);
    }

    #[test]
    fn probe_answer_error_shape() {
        let err = Bolt12Error {
            code: "BOLT12_FIXED_AMOUNT",
            message:
                "Make the offer for any amount. MoreInLaw asks for your consultation fee each time."
                    .to_string(),
        };
        let ans = probe_answer(Err(err));
        assert_eq!(ans["ok"], false);
        assert_eq!(ans["code"], "BOLT12_FIXED_AMOUNT");
        assert_eq!(
            ans["reason"],
            "Make the offer for any amount. MoreInLaw asks for your consultation fee each time."
        );
    }
}
