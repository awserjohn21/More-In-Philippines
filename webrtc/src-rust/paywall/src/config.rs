// src/config.rs
use reqwest::Client;
use std::collections::HashMap;
use std::env;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use crate::services::btcpay::BtcPayClient;
use nostr_sdk::Keys;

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
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        let database_url = env::var("DATABASE_URL")
            .map_err(|_| "DATABASE_URL must be set")?;

        let platform_wallet = env::var("PLATFORM_WALLET")
            .map_err(|_| "PLATFORM_WALLET must be set")?;

        // Platform fee is being phased out: the fee is now forced to 0 in the payment
        // handlers regardless of this value (see invoice.rs / btcpay_onchain.rs). The env
        // var is optional and retained only for startup display / backward-compat.
        let platform_fee_percentage = env::var("PLATFORM_FEE_PERCENTAGE")
            .ok()
            .and_then(|v| v.parse::<f64>().ok())
            .unwrap_or(0.0);

        let btcpay_url = env::var("BTCPAY_URL")
            .map_err(|_| "BTCPAY_URL must be set")?;

        let btcpay_api_key = env::var("BTCPAY_API_KEY")
            .map_err(|_| "BTCPAY_API_KEY must be set")?;

        let btcpay_store_id = env::var("BTCPAY_STORE_ID")
            .map_err(|_| "BTCPAY_STORE_ID must be set")?;

        // Standard client — no invalid cert bypass needed with BTCPay
        let http_client = Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .map_err(|e| format!("Failed to build HTTP client: {}", e))?;

        Ok(Self {
            database_url,
            platform_wallet,
            platform_fee_percentage,
            btcpay_url,
            btcpay_api_key,
            btcpay_store_id,
            wallet_cooldown: Arc::new(Mutex::new(HashMap::new())),
            verify_rate_limit: Arc::new(Mutex::new(HashMap::new())),
            http_client,
            nostr_zapper_keys: Keys::generate(),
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
        println!("🏦 Platform wallet: {}", self.platform_wallet);
        println!("₿  BTCPay Server: {}", self.btcpay_url);
        println!("🏪 BTCPay Store: {}", self.btcpay_store_id);
        println!();
    }
}