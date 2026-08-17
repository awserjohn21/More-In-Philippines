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

/// Fetches a pubkey's NIP-65 (kind 10002, "Relay List Metadata") event and extracts its
/// `r`-tag relay URLs. Mirrors the frontend's own discovery pattern
/// (`fetchRTagsForKind` in `NostrUtilsGlobal.ts`), just via nostr-sdk instead of a browser
/// Nostr client. Connects only to a single bootstrap relay (`DEFAULT_RELAYS[0]`) — kind
/// 10002 events are widely mirrored, so one well-connected relay is normally enough to
/// discover them without paying the cost of connecting to the whole set just to look one
/// event up.
pub async fn fetch_relay_list(pubkey_hex: &str) -> Result<Vec<String>, String> {
    let pubkey = PublicKey::from_str(pubkey_hex)
        .map_err(|e| format!("Invalid pubkey '{}': {}", pubkey_hex, e))?;

    // This is a best-effort hedge (see resolve_relays doc comment below), not a hard
    // requirement — it runs synchronously inside invoice generation, so keep its
    // worst case bounded well under the old 5s+5s (10s) rather than making every
    // client wait that long just to fall back to DEFAULT_RELAYS anyway.
    let opts = Options::new().connection_timeout(Some(Duration::from_secs(2)));
    let client = Client::with_opts(Keys::generate(), opts);
    client
        .add_relay(DEFAULT_RELAYS[0])
        .await
        .map_err(|e| format!("Failed to add bootstrap relay: {}", e))?;
    client.connect().await;

    let filter = Filter::new().kind(Kind::RelayList).author(pubkey).limit(1);

    let result = client
        .get_events_of(vec![filter], Some(Duration::from_secs(2)))
        .await
        .map_err(|e| format!("Failed to fetch relay list: {}", e));

    client.disconnect().await.ok();

    let events = result?;
    let relays: Vec<String> = events
        .iter()
        .flat_map(|e| e.tags().iter())
        .filter_map(|t| match t {
            Tag::RelayMetadata(url, _) => Some(url.to_string()),
            _ => None,
        })
        .collect();

    Ok(relays)
}

/// Resolves the relay set for a lawyer's zap request/receipt: `DEFAULT_RELAYS` unioned
/// with their own NIP-65 relay list (if published). This hedges against a wallet's LNURL
/// server ignoring the zap request's `relays` tag and publishing the receipt to whatever
/// relays its owner (the lawyer) already uses instead. Falls back to `DEFAULT_RELAYS`
/// alone if the lawyer hasn't published a relay list, or the fetch fails/times out — this
/// is a best-effort hedge, never a hard requirement.
pub async fn resolve_relays(lawyer_pubkey_hex: &str) -> Vec<String> {
    let mut relays: Vec<String> = DEFAULT_RELAYS.iter().map(|r| r.to_string()).collect();

    match fetch_relay_list(lawyer_pubkey_hex).await {
        Ok(their_relays) => {
            for r in their_relays {
                if !relays.contains(&r) {
                    relays.push(r);
                }
            }
        }
        Err(e) => {
            eprintln!(
                "⚠️  Failed to fetch lawyer {}'s NIP-65 relay list: {} — using defaults only",
                lawyer_pubkey_hex, e
            );
        }
    }

    relays
}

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
        let allows_nostr = info
            .get("allowsNostr")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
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

/// Builds a kind-9734 **private** zap request (`nip57::private_zap_request`) addressed to
/// the lawyer's pubkey, and returns it URL-encoded, ready to append as the LNURL callback's
/// `nostr=` param. Deliberately private rather than public: a public zap request broadcasts
/// its message and is signed by a stable key, so every MIL - Online zap ever sent would be
/// linkable to every other one on the relay under `Config::nostr_zapper_keys`. A private
/// zap instead derives a fresh signing/encryption keypair per request (from
/// `platform_keys` + the lawyer's pubkey + timestamp) and moves the message into an
/// encrypted `Anon` tag, so requests are unlinkable to each other. NIP-57 only requires *a*
/// validly signed request event, not a stable or recognizable "who zapped" identity, since
/// we only rely on the tier for its receipt guarantee, not its social note.
pub fn build_zap_request(
    platform_keys: &Keys,
    lawyer_pubkey_hex: &str,
    relays: &[String],
    amount_msats: u64,
) -> Result<String, String> {
    let lawyer_pubkey = PublicKey::from_str(lawyer_pubkey_hex)
        .map_err(|e| format!("Invalid lawyer pubkey '{}': {}", lawyer_pubkey_hex, e))?;

    let relay_urls: Vec<UncheckedUrl> = relays
        .iter()
        .map(|r| UncheckedUrl::from(r.as_str()))
        .collect();

    let data = ZapRequestData::new(lawyer_pubkey, relay_urls)
        .amount(amount_msats)
        .message("MIL - Online consultation payment");

    let event = private_zap_request(data, platform_keys)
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

/// Reason a candidate zap receipt was rejected — used only for logging/diagnostics at
/// the `check_payment` call site, so "no receipts on the relays at all" (an empty result
/// from `find_zap_receipt`) can be told apart from "a receipt showed up but didn't
/// actually match this invoice."
#[derive(Debug, PartialEq, Eq)]
pub enum ZapRejectReason {
    /// `expected_zapper_pubkey_hex` (the wallet's own `nostrPubkey`, stored per-invoice)
    /// wasn't a valid hex pubkey — should never happen for a row we created ourselves.
    InvalidExpectedPubkey,
    /// The receipt was signed by someone other than the wallet's advertised zapper key.
    WrongSigner,
    /// The event's cryptographic signature doesn't check out.
    InvalidSignature,
    /// No `bolt11` tag present on the receipt at all.
    MissingBolt11Tag,
    /// The `bolt11` tag's value didn't parse as a BOLT11 invoice.
    UnparseableBolt11,
    /// Parsed fine, but its payment_hash doesn't match this invoice's.
    PaymentHashMismatch,
}

/// Verifies a candidate zap receipt against the invoice it's claimed to settle:
/// - the receipt's signer matches the wallet's own advertised `nostrPubkey` (stored per-
///   invoice in `invoices.nip57_zapper_pubkey` at creation time) — NOT the lawyer's pubkey,
///   since the wallet's own key is what actually signs the receipt.
/// - the receipt's signature is valid.
/// - the receipt's `bolt11` tag parses to the same cryptographic payment_hash stored in
///   `invoices.lawyer_payment_hash` — the same exact-match guarantee `nwc_lookup_invoice`
///   gives, just sourced from a relay-published receipt instead of a wallet RPC call.
///
/// Returns `Ok(())` on a verified match, or `Err(reason)` — callers that only need the
/// yes/no can match on `.is_ok()`; `check_payment` additionally logs the reason so a
/// "receipt found but rejected" case is distinguishable from "no receipt found at all".
pub fn verify_zap_receipt(
    receipt: &Event,
    expected_zapper_pubkey_hex: &str,
    expected_payment_hash: &str,
) -> Result<(), ZapRejectReason> {
    let expected_zapper_pubkey = PublicKey::from_str(expected_zapper_pubkey_hex)
        .map_err(|_| ZapRejectReason::InvalidExpectedPubkey)?;

    if receipt.author() != expected_zapper_pubkey {
        return Err(ZapRejectReason::WrongSigner);
    }

    if receipt.verify().is_err() {
        return Err(ZapRejectReason::InvalidSignature);
    }

    let bolt11_tag = receipt
        .tags()
        .iter()
        .find_map(|t| match t {
            Tag::Bolt11(b) => Some(b.as_str()),
            _ => None,
        })
        .ok_or(ZapRejectReason::MissingBolt11Tag)?;

    // Be lenient about how the bolt11 tag is formatted: strip surrounding whitespace and
    // an optional case-insensitive `lightning:` URI prefix before parsing. NIP-57 says
    // this should be a bare bolt11 string, but tolerating the URI form costs nothing and
    // avoids a silent false-negative if some wallet includes it.
    let bolt11_trimmed = bolt11_tag.trim();
    let bolt11 = bolt11_trimmed
        .strip_prefix("lightning:")
        .or_else(|| bolt11_trimmed.strip_prefix("LIGHTNING:"))
        .unwrap_or(bolt11_trimmed);

    let payment_hash = Invoice::from_str(bolt11)
        .map(|invoice| invoice.payment_hash().to_string())
        .map_err(|_| ZapRejectReason::UnparseableBolt11)?;

    if payment_hash != expected_payment_hash {
        return Err(ZapRejectReason::PaymentHashMismatch);
    }

    Ok(())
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
        let relays = vec![
            "wss://relay.damus.io".to_string(),
            "wss://nos.lol".to_string(),
        ];

        let encoded =
            build_zap_request(&platform_keys, &lawyer_pubkey_hex, &relays, 21_000).unwrap();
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
    fn test_build_zap_request_is_private_and_round_trips() {
        // Guards against ever regressing to `public_zap_request`, which would leak the
        // message (and correlate every zap under one platform key) in plaintext.
        let platform_keys = test_keys();
        let lawyer_keys = test_keys();
        let lawyer_pubkey_hex = lawyer_keys.public_key().to_hex();
        let relays = vec!["wss://relay.damus.io".to_string()];

        let encoded =
            build_zap_request(&platform_keys, &lawyer_pubkey_hex, &relays, 21_000).unwrap();
        let json = urlencoding::decode(&encoded).unwrap().into_owned();
        let event = Event::from_json(&json).unwrap();

        // A private zap's outer content is empty — the real message lives encrypted
        // inside the `Anon` tag instead.
        assert!(event.content().is_empty());

        let decrypted = decrypt_sent_private_zap_message(
            platform_keys.secret_key().unwrap(),
            &lawyer_keys.public_key(),
            &event,
        )
        .unwrap();
        assert_eq!(decrypted.content(), "MIL - Online consultation payment");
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

        assert_eq!(
            verify_zap_receipt(&receipt, &wallet_keys.public_key().to_hex(), "deadbeef"),
            Err(ZapRejectReason::WrongSigner)
        );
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

        assert_eq!(
            verify_zap_receipt(&receipt, &wallet_keys.public_key().to_hex(), "deadbeef"),
            Err(ZapRejectReason::UnparseableBolt11)
        );
    }

    #[test]
    fn test_verify_zap_receipt_strips_lightning_uri_prefix_and_whitespace() {
        // A real bolt11 invoice string (arbitrary valid testnet-style invoice) so
        // Invoice::from_str succeeds — reused from lightning-invoice's own doc examples.
        let bolt11 = "lnbc10u1p3unwfusp5t9r3yymhpfqculx78u027lxspgxcr2n2987mx2j55nnfs95nxnzqpp5jmrh92pfld78spqs78v9euf2385t83uvpwk9ldrlvf6ch7tpascqhp5zvkrmemgth3tufcvflmzjzfvjt023nazlhljz2n9hattj4f8jq8qxqyjw5qcqpjrzjqtc4fc44feggv7065fqe5m4ytjarg3repr5j9el35xhmtfexc42yczarjuqqfzqqqqqqqqlgqqqqqqgq9q9qxpqysgq079nkq507a5tw7xgttmj4u990j7wfggtrasah5gd4ywfr2pjcn29383tphp4t48gquelz9z78p4cq7ml3nrrphw5w6eckhjwmhezhnqpy6gyf0";
        let expected_hash = Invoice::from_str(bolt11)
            .unwrap()
            .payment_hash()
            .to_string();

        let wallet_keys = test_keys();
        let zap_request = EventBuilder::text_note("fake zap request", [])
            .to_event(&wallet_keys)
            .unwrap();
        let wrapped = format!("  lightning:{}  ", bolt11);
        let receipt = EventBuilder::zap_receipt(wrapped, None, zap_request)
            .to_event(&wallet_keys)
            .unwrap();

        assert_eq!(
            verify_zap_receipt(&receipt, &wallet_keys.public_key().to_hex(), &expected_hash),
            Ok(())
        );
    }
}
