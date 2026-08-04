// src/services/nip57.rs
//
// NIP-57 zap-receipt verification tier: a receipt-based side channel for wallets (e.g.
// Wallet of Satoshi) that support neither LUD-21 `verify` nor NWC. Per NIP-57, the
// RECIPIENT's own LNURL-pay backend does all the work — it advertises `allowsNostr` /
// `nostrPubkey`, accepts a signed zap request (kind 9734) on the invoice callback, and on
// settlement signs + publishes a kind 9735 zap receipt to the requested relays. This
// needs no lawyer setup beyond the `npub` MIL - Online already stores for every lawyer —
// unlike NWC, which requires the lawyer to paste a connection string. Mirrors
// services/nwc.rs's shape so the two verification paths read the same way at call sites.

use lightning_invoice::Invoice;
use nostr_sdk::prelude::*;
use std::str::FromStr;
use std::time::Duration;

/// Relay set used both to request the zap receipt (embedded in the zap request's
/// `relays` tag) and to read it back. Matches the frontend's own default relay list
/// (`src/components/States/NostrStates.tsx` `DEFAULT_RELAYS`) so publish and read sets
/// overlap — the same relay-consistency caveat that already applies to Nostr profile
/// publishing elsewhere in this codebase.
pub const DEFAULT_RELAYS: &[&str] = &[
    "wss://relay.damus.io",
    "wss://relay.snort.social",
    "wss://relay.primal.net",
    "wss://nos.lol",
    "wss://relay.nostr.band",
];

/// NIP-57 capability advertised by a wallet's LNURL-pay metadata response.
pub struct Nip57Support {
    pub allows_nostr: bool,
    pub nostr_pubkey: Option<String>,
}

impl Nip57Support {
    /// Parses the `allowsNostr` / `nostrPubkey` fields from the LNURL-pay metadata JSON
    /// (`services::btcpay::lnurl_request_invoice`'s "info" step already fetches this as
    /// generic JSON — this just reads two more fields off the same value).
    pub fn from_lnurl_metadata(info: &serde_json::Value) -> Self {
        let allows_nostr = info.get("allowsNostr").and_then(|v| v.as_bool()).unwrap_or(false);
        let nostr_pubkey = info
            .get("nostrPubkey")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());

        Self {
            allows_nostr: allows_nostr && nostr_pubkey.is_some(),
            nostr_pubkey,
        }
    }
}

/// Converts a bech32 `npub1...` (as stored in `users.npub`) to the hex pubkey NIP-57
/// tags/filters need.
pub fn npub_to_hex(npub: &str) -> Result<String, String> {
    PublicKey::from_bech32(npub)
        .map(|pk| pk.to_hex())
        .map_err(|e| format!("Invalid npub '{}': {}", npub, e))
}

/// Builds and signs a kind-9734 zap request addressed to the lawyer's pubkey, and returns
/// it URL-encoded, ready to append as the LNURL callback's `nostr=` param. Signed with the
/// platform's ephemeral per-boot key (`Config::nostr_zapper_keys`) — NIP-57 only requires
/// *a* validly signed request event, not a stable or recognizable "who zapped" identity,
/// since we only rely on the tier for its receipt guarantee, not its social note.
pub fn build_zap_request(
    platform_keys: &Keys,
    lawyer_pubkey_hex: &str,
    relays: &[String],
    amount_msats: u64,
) -> Result<String, String> {
    let lawyer_pubkey = PublicKey::from_str(lawyer_pubkey_hex)
        .map_err(|e| format!("Invalid lawyer pubkey '{}': {}", lawyer_pubkey_hex, e))?;

    let relay_urls: Vec<UncheckedUrl> = relays.iter().map(|r| UncheckedUrl::from(r.as_str())).collect();

    let data = ZapRequestData::new(lawyer_pubkey, relay_urls)
        .amount(amount_msats)
        .message("MIL - Online consultation payment");

    let event = EventBuilder::public_zap_request(data)
        .to_event(platform_keys)
        .map_err(|e| format!("Failed to sign zap request: {}", e))?;

    let json = event.as_json();
    Ok(urlencoding::encode(&json).into_owned())
}

/// One-shot fetch of kind-9735 zap receipts tagging the lawyer's pubkey, published since
/// `since_unix`. Mirrors the polling model `check_payment` already uses for every other
/// tier — no persistent subscription, just a fresh connect-fetch-disconnect per poll.
pub async fn find_zap_receipt(
    relays: &[String],
    lawyer_pubkey_hex: &str,
    since_unix: u64,
) -> Result<Vec<Event>, String> {
    let lawyer_pubkey = PublicKey::from_str(lawyer_pubkey_hex)
        .map_err(|e| format!("Invalid lawyer pubkey '{}': {}", lawyer_pubkey_hex, e))?;

    // Throwaway keys — we're only reading here, this client never signs or publishes.
    // IMPORTANT: `Options` defaults to `connection_timeout: None`, under which
    // `connect()` fires off a background reconnect loop and returns immediately
    // WITHOUT waiting for the WebSocket handshake — `get_events_of` right after would
    // then often run before any relay is actually connected, silently returning no
    // events even when the receipt exists. Setting an explicit connection_timeout makes
    // `connect()` genuinely block (per relay, up to this timeout) until connected.
    let opts = Options::new().connection_timeout(Some(Duration::from_secs(8)));
    let client = Client::with_opts(Keys::generate(), opts);
    for relay in relays {
        client
            .add_relay(relay.as_str())
            .await
            .map_err(|e| format!("Failed to add relay '{}': {}", relay, e))?;
    }
    client.connect().await;

    let filter = Filter::new()
        .kind(Kind::ZapReceipt)
        .pubkey(lawyer_pubkey)
        .since(Timestamp::from(since_unix));

    let result = client
        .get_events_of(vec![filter], Some(Duration::from_secs(10)))
        .await
        .map_err(|e| format!("Failed to fetch zap receipts: {}", e));

    client.disconnect().await.ok();

    result
}

/// Verifies a candidate zap receipt against the invoice it's claimed to settle:
/// - the receipt's signer matches the wallet's own advertised `nostrPubkey` (stored per-
///   invoice in `invoices.nip57_zapper_pubkey` at creation time) — NOT the lawyer's pubkey,
///   since the wallet's own key is what actually signs the receipt.
/// - the receipt's signature is valid.
/// - the receipt's `bolt11` tag parses to the same cryptographic payment_hash stored in
///   `invoices.lawyer_payment_hash` — the same exact-match guarantee `nwc_lookup_invoice`
///   gives, just sourced from a relay-published receipt instead of a wallet RPC call.
pub fn verify_zap_receipt(
    receipt: &Event,
    expected_zapper_pubkey_hex: &str,
    expected_payment_hash: &str,
) -> bool {
    let expected_zapper_pubkey = match PublicKey::from_str(expected_zapper_pubkey_hex) {
        Ok(pk) => pk,
        Err(_) => return false,
    };

    if receipt.author() != expected_zapper_pubkey {
        return false;
    }

    if receipt.verify().is_err() {
        return false;
    }

    let bolt11 = match receipt.tags().iter().find_map(|t| match t {
        Tag::Bolt11(b) => Some(b.as_str()),
        _ => None,
    }) {
        Some(b) => b,
        None => return false,
    };

    let payment_hash = match Invoice::from_str(bolt11) {
        Ok(invoice) => invoice.payment_hash().to_string(),
        Err(_) => return false,
    };

    payment_hash == expected_payment_hash
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_keys() -> Keys {
        Keys::generate()
    }

    #[test]
    fn test_build_zap_request_shape() {
        let platform_keys = test_keys();
        let lawyer_keys = test_keys();
        let lawyer_pubkey_hex = lawyer_keys.public_key().to_hex();
        let relays = vec!["wss://relay.damus.io".to_string(), "wss://nos.lol".to_string()];

        let encoded = build_zap_request(&platform_keys, &lawyer_pubkey_hex, &relays, 21_000).unwrap();
        let json = urlencoding::decode(&encoded).unwrap().into_owned();
        let event = Event::from_json(&json).unwrap();

        assert_eq!(event.kind(), Kind::ZapRequest);
        assert!(event.verify().is_ok());
        assert!(event
            .tags()
            .iter()
            .any(|t| matches!(t, Tag::PublicKey { public_key, .. } if public_key.to_hex() == lawyer_pubkey_hex)));
    }

    #[test]
    fn test_nip57_support_parsing() {
        let info = serde_json::json!({
            "callback": "https://example.com/cb",
            "allowsNostr": true,
            "nostrPubkey": "abc123"
        });
        let support = Nip57Support::from_lnurl_metadata(&info);
        assert!(support.allows_nostr);
        assert_eq!(support.nostr_pubkey, Some("abc123".to_string()));
    }

    #[test]
    fn test_nip57_support_missing_pubkey_is_unsupported() {
        let info = serde_json::json!({ "callback": "https://example.com/cb", "allowsNostr": true });
        let support = Nip57Support::from_lnurl_metadata(&info);
        assert!(!support.allows_nostr);
    }

    #[test]
    fn test_verify_zap_receipt_rejects_wrong_signer() {
        let wallet_keys = test_keys();
        let other_keys = test_keys();
        let zap_request = EventBuilder::text_note("fake zap request", [])
            .to_event(&wallet_keys)
            .unwrap();
        let receipt = EventBuilder::zap_receipt("lnbc1notarealinvoice", None, zap_request)
            .to_event(&other_keys)
            .unwrap();

        assert!(!verify_zap_receipt(&receipt, &wallet_keys.public_key().to_hex(), "deadbeef"));
    }

    #[test]
    fn test_verify_zap_receipt_rejects_payment_hash_mismatch() {
        let wallet_keys = test_keys();
        let zap_request = EventBuilder::text_note("fake zap request", [])
            .to_event(&wallet_keys)
            .unwrap();
        // Valid-looking but unparseable "bolt11" — verify_zap_receipt must reject rather
        // than panic when the tag isn't a real invoice.
        let receipt = EventBuilder::zap_receipt("not-a-real-bolt11", None, zap_request)
            .to_event(&wallet_keys)
            .unwrap();

        assert!(!verify_zap_receipt(&receipt, &wallet_keys.public_key().to_hex(), "deadbeef"));
    }
}
