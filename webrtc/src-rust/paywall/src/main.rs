// src/main.rs
mod auth;
mod config;
mod database;
mod encrypt;
mod errors;
mod handlers;
mod models;
mod payments_gate;
mod services;
mod utils;

use actix_cors::Cors;
use actix_files::Files;
use actix_web::{web, App, HttpServer};
use dotenv::dotenv;
use openssl::ssl::{SslAcceptor, SslFiletype, SslMethod};
use tracing_subscriber::{fmt, EnvFilter};

use config::Config;
use database::Database;
use handlers::*;

use crate::handlers::btcpay_onchain;
use crate::services::btcpay::init_btcpay_onchain_table;

fn init_logging() {
    let env_filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));

    let log_format = std::env::var("LOG_FORMAT")
        .unwrap_or_else(|_| "pretty".to_string())
        .to_lowercase();

    match log_format.as_str() {
        "json" => {
            fmt()
                .with_env_filter(env_filter)
                .with_target(false)
                .json()
                .init();
        }
        _ => {
            fmt()
                .with_env_filter(env_filter)
                .with_target(false)
                .compact()
                .init();
        }
    }
}

#[actix_web::main]
async fn main() -> std::io::Result<()> {
    dotenv().ok();
    init_logging();

    let config = Config::from_env().expect("Failed to load configuration");
    let db = Database::init(&config.database_url)
        .await
        .expect("Failed to initialize database");

    init_btcpay_onchain_table(&db.pool)
        .await
        .expect("Failed to create btcpay_onchain_payments table");

    if !config.platform_wallet.is_empty() {
        db.record_platform_wallet(&config.platform_wallet).await;
    }

    // Lightning invoice cleanup loop
    let db_clone = db.pool.clone();
    tokio::spawn(async move {
        loop {
            eprintln!("[invoice cleanup] task started");
            services::invoice::cleanup_expired_invoices(db_clone.clone()).await;
            eprintln!("[invoice cleanup] task exited unexpectedly — restarting in 5s");
            tokio::time::sleep(tokio::time::Duration::from_secs(5)).await;
        }
    });

    // The forwarders move paid bookings' money through BTCPay and read its settings themselves
    // (panicking without them), so they only run when BTCPay is configured. Without it payments
    // are off (Config::from_env enforces that), and there is nothing to forward.
    if config.btcpay_configured {
        // On-chain payment forwarder
        let db_clone = db.pool.clone();
        tokio::spawn(async move {
            loop {
                eprintln!("[onchain forwarder] task started");
                services::forwarder::onchain_payment_forwarder(db_clone.clone()).await;
                eprintln!("[onchain forwarder] task exited unexpectedly — restarting in 5s");
                tokio::time::sleep(tokio::time::Duration::from_secs(5)).await;
            }
        });

        // Lightning payment forwarder (retryable — mirrors the on-chain forwarder)
        let db_clone = db.pool.clone();
        tokio::spawn(async move {
            loop {
                eprintln!("[lightning forwarder] task started");
                services::forwarder::lightning_payment_forwarder(db_clone.clone()).await;
                eprintln!("[lightning forwarder] task exited unexpectedly — restarting in 5s");
                tokio::time::sleep(tokio::time::Duration::from_secs(5)).await;
            }
        });
    } else {
        eprintln!("[forwarders] not started: BTCPay isn't configured and payments are off");
    }

    // Static-address on-chain watcher. Reads the private Electrum server and only touches rows
    // with watch_status set, so it runs independently of BTCPay and does nothing until the new
    // flow creates requests.
    if let Some(onchain) = config.onchain.clone() {
        let db_clone = db.pool.clone();
        tokio::spawn(async move {
            loop {
                eprintln!("[onchain watcher] task started");
                services::onchain_watcher::onchain_watcher(db_clone.clone(), onchain.clone()).await;
                eprintln!("[onchain watcher] task exited unexpectedly — restarting in 5s");
                tokio::time::sleep(tokio::time::Duration::from_secs(5)).await;
            }
        });
    } else {
        eprintln!("[onchain watcher] not started: ELECTRUM_URL / ONCHAIN_NETWORK not set");
    }

    let use_https = std::env::var("USE_HTTPS").unwrap_or_else(|_| "true".to_string()) == "true";

    config.print_startup_info(use_https);

    let app_factory = move || {
        let cors = Cors::default()
            .allow_any_origin()
            .allowed_methods(vec!["GET", "POST", "DELETE"])
            .allowed_headers(vec!["Content-Type", "Authorization"])
            .supports_credentials();

        App::new()
            .wrap(cors)
            .app_data(web::Data::new(config.clone()))
            .app_data(web::Data::new(db.clone()))
            .configure(configure_routes)
            .service(Files::new("/", "./frontend").index_file("index.html"))
    };

    if use_https {
        let mut builder = SslAcceptor::mozilla_intermediate(SslMethod::tls()).unwrap();
        let key = tls_path("TLS_KEY_PATH", "localhost+2-key.pem");
        let cert = tls_path("TLS_CERT_PATH", "localhost+2.pem");
        builder
            .set_private_key_file(&key, SslFiletype::PEM)
            .unwrap_or_else(|e| panic!("{}", tls_hint(&key, &e.to_string())));
        builder
            .set_certificate_chain_file(&cert)
            .unwrap_or_else(|e| panic!("{}", tls_hint(&cert, &e.to_string())));

        HttpServer::new(app_factory)
            .bind_openssl(("0.0.0.0", 8084), builder)?
            .run()
            .await
    } else {
        HttpServer::new(app_factory)
            .bind(("0.0.0.0", 8084))?
            .run()
            .await
    }
}

fn configure_routes(cfg: &mut web::ServiceConfig) {
    cfg
        // Lightning invoice endpoints
        .service(invoice::generate_invoice)
        .service(invoice::check_payment)
        .service(invoice::confirm_manual_payment)
        .service(invoice::probe_lnurl)
        .service(invoice::probe_nwc)
        .service(invoice::probe_wallet_match)
        .service(invoice::confirm_offer_payment)
        // Monthly pro bono endpoints
        .service(probono::generate_monthly_probono_code)
        .service(probono::get_lawyer_monthly_probono_codes)
        .service(probono::validate_monthly_probono_code)
        .service(probono::use_monthly_probono_code)
        .service(probono::get_user_probono_usage)
        .service(probono::get_probono_settings)
        .service(probono::update_probono_limit)
        // On-chain payment endpoints
        .service(btcpay_onchain::generate_onchain_payment)
        .service(btcpay_onchain::check_onchain_payment)
        .service(btcpay_onchain::get_user_onchain_payments)
        .service(btcpay_onchain::get_client_payments)
        .service(btcpay_onchain::probe_btcpay)
        // Refund endpoints (cancelled paid bookings)
        .service(refund::mint_refund)
        .service(refund::check_refund)
        .service(refund::confirm_preimage);
}

/// Same lookup as the backend: the env override, else `webrtc/` or `src-rust/`, since
/// `npm run paywall` starts it from `src-rust/` while the certificate lives in `webrtc/`.
fn tls_path(var: &str, file: &str) -> String {
    if let Some(p) = std::env::var(var).ok().filter(|p| !p.trim().is_empty()) {
        return p;
    }
    [
        file.to_string(),
        format!("../{file}"),
        format!("../../{file}"),
    ]
    .into_iter()
    .find(|c| std::path::Path::new(c).exists())
    .unwrap_or_else(|| file.to_string())
}

fn tls_hint(path: &str, err: &str) -> String {
    format!(
        "[BOOT] paywall could not load TLS file {path}: {err}. Run in webrtc/: \
         mkcert -cert-file localhost+2.pem -key-file localhost+2-key.pem localhost 127.0.0.1 ::1 \
         (or set USE_HTTPS=false, or TLS_CERT_PATH / TLS_KEY_PATH)"
    )
}
