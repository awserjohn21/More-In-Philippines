// src/config.rs
use crate::payments_gate::payments_enabled;
use crate::services::btcpay::BtcPayClient;
use crate::services::probono_code::CodeKey;
use nostr_sdk::Keys;
use reqwest::Client;
use std::collections::HashMap;
use std::env;
use std::sync::{Arc, Mutex};
use std::time::Instant;

#[derive(Clone)]
pub struct Config {
    pub database_url: String,
    pub platform_fee_percentage: f64,

    // BTCPay replaces both Alby Hub and LDK Node
    pub btcpay_url: String,
    pub btcpay_api_key: String,
    pub btcpay_store_id: String,

    // Platform's own Lightning address (for receiving — still needed for LNURL forwarding)
    pub platform_wallet: String,

    // All four of platform_wallet / btcpay_url / btcpay_api_key / btcpay_store_id are set. When
    // false (allowed only while payments are off) those fields are empty strings, the payment
    // forwarders aren't started, and anything that would call BTCPay answers 503 instead.
    pub btcpay_configured: bool,

    // Rate limiting (unchanged)
    pub wallet_cooldown: Arc<Mutex<HashMap<String, Instant>>>,
    pub verify_rate_limit: Arc<Mutex<HashMap<i32, Instant>>>,

    // http_client for LNURL fetching (no danger_accept_invalid_certs needed now)
    pub http_client: Client,

    // Ephemeral "zapper" identity used to sign NIP-57 zap requests (kind 9734) when
    // minting an invoice on a wallet that advertises `allowsNostr`. Regenerated on every
    // process boot — verification checks the zap RECEIPT's signer (the wallet's own
    // advertised nostrPubkey, stored per-invoice), never this key, so it doesn't need to
    // be stable across restarts or tied to any real identity.
    pub nostr_zapper_keys: Keys,

    // HMAC key for pro bono codes (PROBONO_CODE_HMAC_KEY). None = issuing answers 503;
    // redeeming stored codes needs no key.
    pub probono_code_key: Option<CodeKey>,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        let database_url = env::var("DATABASE_URL").map_err(|_| "DATABASE_URL must be set")?;

        let probono_code_key = CodeKey::from_env()?;

        let payment = payment_settings(|name| env::var(name).ok(), payments_enabled())?;

        // Platform fee is being phased out: the fee is now forced to 0 in the payment
        // handlers regardless of this value (see invoice.rs / btcpay_onchain.rs). The env
        // var is optional and retained only for startup display / backward-compat.
        let platform_fee_percentage = env::var("PLATFORM_FEE_PERCENTAGE")
            .ok()
            .and_then(|v| v.parse::<f64>().ok())
            .unwrap_or(0.0);

        // Standard client — no invalid cert bypass needed with BTCPay
        let http_client = Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .map_err(|e| format!("Failed to build HTTP client: {}", e))?;

        Ok(Self {
            database_url,
            platform_wallet: payment.platform_wallet,
            platform_fee_percentage,
            btcpay_url: payment.btcpay_url,
            btcpay_api_key: payment.btcpay_api_key,
            btcpay_store_id: payment.btcpay_store_id,
            btcpay_configured: payment.configured,
            wallet_cooldown: Arc::new(Mutex::new(HashMap::new())),
            verify_rate_limit: Arc::new(Mutex::new(HashMap::new())),
            http_client,
            nostr_zapper_keys: Keys::generate(),
            probono_code_key,
        })
    }

    /// Build a BtcPayClient from config — call this in handlers
    pub fn btcpay_client(&self) -> BtcPayClient {
        BtcPayClient::new(
            self.btcpay_url.clone(),
            self.btcpay_api_key.clone(),
            self.btcpay_store_id.clone(),
        )
    }

    pub fn print_startup_info(&self, use_https: bool) {
        let protocol = if use_https { "https" } else { "http" };
        println!("🚀 Lightning Paywall running at {protocol}://localhost:8084");
        println!("💰 Platform fee: {:.1}%", self.platform_fee_percentage);
        if self.btcpay_configured {
            println!("🏦 Platform wallet: {}", self.platform_wallet);
            println!("₿  BTCPay Server: {}", self.btcpay_url);
            println!("🏪 BTCPay Store: {}", self.btcpay_store_id);
        } else {
            println!("💳 Payments off and BTCPay not configured: pro bono codes only");
        }
        println!();
    }
}

/// The settings only paid booking uses. Pro bono codes need none of them.
const PAYMENT_VARS: [&str; 4] = [
    "PLATFORM_WALLET",
    "BTCPAY_URL",
    "BTCPAY_API_KEY",
    "BTCPAY_STORE_ID",
];

struct PaymentSettings {
    platform_wallet: String,
    btcpay_url: String,
    btcpay_api_key: String,
    btcpay_store_id: String,
    configured: bool,
}

/// While payments are off (the launch default, see payments_gate) the paywall still has to start,
/// because it also serves pro bono codes — the only way to book. Requiring BTCPay credentials
/// there made it crash on a server that never takes a payment. With payments on, every one of
/// them is still required, so a misconfigured server fails at startup, not on the first payment.
/// A blank value counts as missing. `get` is a parameter so tests don't touch process env.
fn payment_settings(
    get: impl Fn(&str) -> Option<String>,
    payments_on: bool,
) -> Result<PaymentSettings, String> {
    let [platform_wallet, btcpay_url, btcpay_api_key, btcpay_store_id] =
        PAYMENT_VARS.map(|name| get(name).filter(|v| !v.trim().is_empty()));

    let missing: Vec<&str> = PAYMENT_VARS
        .iter()
        .zip([
            &platform_wallet,
            &btcpay_url,
            &btcpay_api_key,
            &btcpay_store_id,
        ])
        .filter_map(|(name, value)| value.is_none().then_some(*name))
        .collect();

    if payments_on && !missing.is_empty() {
        return Err(format!(
            "{} must be set when PAYMENTS_ENABLED is on",
            missing.join(", ")
        ));
    }

    Ok(PaymentSettings {
        platform_wallet: platform_wallet.unwrap_or_default(),
        btcpay_url: btcpay_url.unwrap_or_default(),
        btcpay_api_key: btcpay_api_key.unwrap_or_default(),
        btcpay_store_id: btcpay_store_id.unwrap_or_default(),
        configured: missing.is_empty(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env_of(pairs: &'static [(&'static str, &'static str)]) -> impl Fn(&str) -> Option<String> {
        move |name| {
            pairs
                .iter()
                .find(|(n, _)| *n == name)
                .map(|(_, v)| v.to_string())
        }
    }

    const ALL_FOUR: &[(&str, &str)] = &[
        ("PLATFORM_WALLET", "platform@example.com"),
        ("BTCPAY_URL", "https://btcpay.example.com"),
        ("BTCPAY_API_KEY", "key"),
        ("BTCPAY_STORE_ID", "store"),
    ];

    #[test]
    fn payments_off_starts_without_any_payment_settings() {
        let s = payment_settings(env_of(&[]), false).unwrap();
        assert!(!s.configured);
        assert!(s.btcpay_url.is_empty() && s.platform_wallet.is_empty());
    }

    #[test]
    fn payments_on_refuses_to_start_and_names_every_missing_setting() {
        let err = payment_settings(env_of(&[("BTCPAY_URL", "https://x")]), true)
            .err()
            .unwrap();
        assert_eq!(
            err,
            "PLATFORM_WALLET, BTCPAY_API_KEY, BTCPAY_STORE_ID must be set when PAYMENTS_ENABLED is on"
        );
    }

    #[test]
    fn all_four_set_means_configured_whether_payments_are_on_or_off() {
        for on in [true, false] {
            let s = payment_settings(env_of(ALL_FOUR), on).unwrap();
            assert!(s.configured);
            assert_eq!(s.btcpay_store_id, "store");
        }
    }

    #[test]
    fn a_blank_value_counts_as_missing() {
        let pairs: &'static [(&str, &str)] = &[
            ("PLATFORM_WALLET", "   "),
            ("BTCPAY_URL", "https://btcpay.example.com"),
            ("BTCPAY_API_KEY", "key"),
            ("BTCPAY_STORE_ID", "store"),
        ];
        assert!(payment_settings(env_of(pairs), true).is_err());
        assert!(!payment_settings(env_of(pairs), false).unwrap().configured);
    }
}
