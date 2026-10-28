// src/services/nwc.rs
//
// NWC (Nostr Wallet Connect / NIP-47) verification tier: a read-only side channel into
// a lawyer's own wallet ledger, used to auto-confirm Lightning payments when the
// lawyer's lud16 wallet doesn't support LUD-21 `verify`. Fully non-custodial — the
// client still pays the lawyer's wallet directly; this only asks that wallet whether
// the invoice settled. Mirrors services/btcpay.rs's check_lnurl_verify / test_connection
// shape so the two verification paths read the same way at call sites.

use crate::encrypt;
use nwc::nostr::nips::nip47::{
    ListTransactionsRequestParams, LookupInvoiceRequestParams, NostrWalletConnectURI,
    TransactionType,
};
use nwc::options::NostrWalletConnectOptions;
use nwc::NWC;
use std::str::FromStr;
use std::sync::OnceLock;
use std::time::Duration;

// The crate default (10s) covers only the response-wait phase, on top of its own
// separately hardcoded 10s relay-connect phase (see `nwc::NWC::init`, not
// configurable via NostrWalletConnectOptions) — under real relay round-trip latency
// the two combined regularly exceed the default before the wallet's response event
// ever arrives, surfacing as a bare "list_transactions failed: timeout" even when
// the payment genuinely settled. 30s is a reasonable default, but relay/wallet latency
// varies a lot by deployment — `NWC_REQUEST_TIMEOUT_SECS` lets an operator tune it
// without a rebuild instead of forcing every environment to eat the same 30s worst case.
const DEFAULT_NWC_REQUEST_TIMEOUT_SECS: u64 = 30;

fn request_timeout() -> Duration {
    static TIMEOUT: OnceLock<Duration> = OnceLock::new();
    *TIMEOUT.get_or_init(|| {
        let secs = std::env::var("NWC_REQUEST_TIMEOUT_SECS")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(DEFAULT_NWC_REQUEST_TIMEOUT_SECS);
        Duration::from_secs(secs)
    })
}

/// Decrypts a lawyer's stored NWC connection string. Same `nonce(12) || ciphertext`
/// AES-256-GCM layout as `btcpay_api_key_enc` (see encrypt.rs) — reuses that decrypt
/// path since the encryption scheme is identical, just a different column.
pub fn decrypt_connection(enc: &[u8]) -> Result<String, String> {
    let key = encrypt::load_key().map_err(|e| e.to_string())?;
    encrypt::decrypt_api_key(&key, enc).map_err(|e| e.to_string())
}

/// Capability probe result for the Wallet-settings save-time check (`/probe-nwc`).
pub struct NwcInfo {
    pub methods: Vec<String>,
}

impl NwcInfo {
    pub fn supports_lookup_invoice(&self) -> bool {
        self.methods.iter().any(|m| m == "lookup_invoice")
    }
}

// The `nwc` crate reports a timed-out request as a plain error whose Display text
// contains "timeout" (it doesn't expose a distinct error variant to match on) — this
// makes that failure mode observable in logs instead of blending into every other NWC
// error, since it's the one operators can actually act on by raising the timeout.
fn warn_if_timeout(op: &str, err: &impl std::fmt::Display) {
    let msg = err.to_string();
    if msg.to_lowercase().contains("timeout") {
        tracing::warn!(
            op,
            timeout_secs = request_timeout().as_secs(),
            "NWC request timed out"
        );
    }
}

async fn connect(connection_uri: &str) -> Result<NWC, String> {
    let uri = NostrWalletConnectURI::from_str(connection_uri.trim())
        .map_err(|e| format!("Invalid NWC connection string: {}", e))?;
    // NWC::new is synchronous as of nwc 0.35 — it connects lazily on the first request
    // instead of eagerly during construction (unlike the 0.30 API this replaced).
    let opts = NostrWalletConnectOptions::default().timeout(request_timeout());
    Ok(NWC::with_opts(uri, opts))
}

/// Connects and reads the wallet's advertised NIP-47 methods. Used by `/probe-nwc` to
/// warn (non-blockingly) when a lawyer pastes a connection string that can't do
/// `lookup_invoice` — e.g. a `pay_invoice`-only scope, which would be dangerous to
/// accept anyway (custody risk) but also useless for our purposes (no verification).
pub async fn nwc_capabilities(connection_uri: &str) -> Result<NwcInfo, String> {
    let client = connect(connection_uri).await?;
    let info = client.get_info().await.map_err(|e| {
        warn_if_timeout("get_info", &e);
        format!("Failed to read wallet capabilities: {}", e)
    })?;
    Ok(NwcInfo {
        methods: info.methods,
    })
}

/// Looks up a single invoice by its cryptographic payment hash and reports whether it
/// has settled. This is the exact-match tier (`nwc_verify`) — strictly stronger than
/// the heuristic offer match below, since the payment_hash ties the check to one
/// specific invoice MoreInLaw - Online itself minted.
pub async fn nwc_lookup_invoice(connection_uri: &str, payment_hash: &str) -> Result<bool, String> {
    let client = connect(connection_uri).await?;
    let result = client
        .lookup_invoice(LookupInvoiceRequestParams {
            payment_hash: Some(payment_hash.to_string()),
            invoice: None,
        })
        .await
        .map_err(|e| {
            warn_if_timeout("lookup_invoice", &e);
            format!("NWC lookup_invoice failed: {}", e)
        })?;
    Ok(result.settled_at.is_some())
}

/// Best-effort match for a payment made via a BOLT12 offer, where no payment_hash is
/// known in advance (the client's wallet fetches its own invoice from the lawyer's node
/// on demand — MoreInLaw - Online never sees it). Filters the wallet's incoming, settled
/// transactions by amount and a time window around when the client claimed to pay.
///
/// This is a HEURISTIC match, not a cryptographic one: an unrelated incoming payment of
/// the same amount in the same window would also match. Callers must record this
/// distinctly (e.g. `payment_method: "nwc_offer_match"`) and never treat it as
/// equivalent to `nwc_lookup_invoice`'s exact-hash confirmation, or auto-confirm a
/// booking solely on it.
pub async fn nwc_find_offer_payment(
    connection_uri: &str,
    amount_sats: i64,
    since_unix: u64,
    until_unix: u64,
) -> Result<bool, String> {
    let client = connect(connection_uri).await?;
    let amount_msats = (amount_sats as u64).saturating_mul(1000);

    let txs = client
        .list_transactions(ListTransactionsRequestParams {
            from: Some(since_unix.into()),
            until: Some(until_unix.into()),
            limit: None,
            offset: None,
            unpaid: Some(false),
            transaction_type: Some(TransactionType::Incoming),
        })
        .await
        .map_err(|e| {
            warn_if_timeout("list_transactions", &e);
            format!("NWC list_transactions failed: {}", e)
        })?;

    Ok(txs
        .iter()
        .any(|t| t.settled_at.is_some() && t.amount >= amount_msats))
}
