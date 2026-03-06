use reqwest::Client;
use std::collections::HashMap;
use std::env;
use std::sync::{Arc, Mutex};
use std::time::Instant;

#[derive(Clone)]
pub struct Config {
    pub database_url: String,
    pub platform_wallet: String,
    pub alby_hub_url: String,
    pub alby_hub_token: String,
    pub platform_fee_percentage: f64,
    pub wallet_cooldown: Arc<Mutex<HashMap<String, Instant>>>,
    pub verify_rate_limit: Arc<Mutex<HashMap<i32, Instant>>>,
    pub http_client: Client,
    pub alby_client: Client,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        let database_url = env::var("DATABASE_URL").map_err(|_| "DATABASE_URL must be set")?;

        let platform_wallet =
            env::var("PLATFORM_WALLET").map_err(|_| "PLATFORM_WALLET must be set")?;

        let alby_hub_url = env::var("ALBY_HUB_URL").map_err(|_| "ALBY_HUB_URL must be set")?;

        let alby_hub_token =
            env::var("ALBY_HUB_TOKEN").map_err(|_| "ALBY_HUB_TOKEN must be set")?;

        let platform_fee_percentage = env::var("PLATFORM_FEE_PERCENTAGE")
            .map_err(|_| "PLATFORM_FEE_PERCENTAGE must be set")?
            .parse::<f64>()
            .map_err(|_| "PLATFORM_FEE_PERCENTAGE must be a valid number")?;

        let http_client = Client::new();

        let alby_client = Client::builder()
            .danger_accept_invalid_certs(true)
            .build()
            .map_err(|e| format!("Failed to build Alby client: {}", e))?;

        Ok(Self {
            database_url,
            platform_wallet,
            alby_hub_url,
            alby_hub_token,
            platform_fee_percentage,
            wallet_cooldown: Arc::new(Mutex::new(HashMap::new())),
            verify_rate_limit: Arc::new(Mutex::new(HashMap::new())),
            http_client,
            alby_client,
        })
    }

    pub fn print_startup_info(&self) {
        println!("🚀 Lightning Paywall running at http://localhost:8084");
        println!("💰 Platform fee: {:.1}%", self.platform_fee_percentage);
        println!("🏦 Platform wallet: {}", self.platform_wallet);
        println!("🔌 Alby Hub: {}", self.alby_hub_url);
        println!();
    }
}
