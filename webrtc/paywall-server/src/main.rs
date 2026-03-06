// src/main.rs
mod config;
mod database;
mod handlers;
mod models;
mod services;
mod utils;

use actix_cors::Cors;
use actix_files::Files;
use actix_web::{web, App, HttpServer};
use dotenv::dotenv;

use config::Config;
use database::Database;
use handlers::*;
use crate::services::ldk_onchain;
use crate::handlers::ldk_onchain as ldk_handlers;

#[actix_web::main]
async fn main() -> std::io::Result<()> {
    dotenv().ok();
    
    // Load configuration
    let config = Config::from_env()
        .expect("Failed to load configuration from environment");
    
    // Initialize database
    let db = Database::init(&config.database_url).await
        .expect("Failed to initialize database");
    
    // Initialize LDK on-chain payments table
    ldk_onchain::init_ldk_onchain_table(&db.pool).await
        .expect("Failed to create ldk_onchain_payments table");
    
    // Spawn background cleanup task (existing)
    let db_clone = db.pool.clone();
    tokio::spawn(async move {
        services::invoice::cleanup_expired_invoices(db_clone).await;
    });
    
    // ✨ NEW: Spawn on-chain payment forwarder task
    let db_clone = db.pool.clone();
    tokio::spawn(async move {
        services::forwarder::onchain_payment_forwarder(db_clone).await;
    });
    
    // Print startup info
    config.print_startup_info();
    
    // Start HTTP server
    HttpServer::new(move || {
        let cors = Cors::default()
            .allow_any_origin()
            .allowed_methods(vec!["GET", "POST", "DELETE"])
            .allowed_headers(vec!["Content-Type"])
            .supports_credentials();
        
        App::new()
            .wrap(cors)
            .app_data(web::Data::new(config.clone()))
            .app_data(web::Data::new(db.clone()))
            .configure(configure_routes)
            .service(Files::new("/", "./frontend").index_file("index.html"))
    })
    .bind(("0.0.0.0", 8084))?
    .run()
    .await
}

fn configure_routes(cfg: &mut web::ServiceConfig) {
    cfg
        // Invoice endpoints
        .service(invoice::generate_invoice)
        .service(invoice::check_payment)
        .service(invoice::verify_payment)
        
        // Time-limited pro bono endpoints
        .service(probono::generate_probono_code)
        .service(probono::get_lawyer_probono_codes)
        .service(probono::validate_probono_code)
        .service(probono::use_probono_code)
        .service(probono::delete_probono_code)
        
        // Monthly pro bono endpoints
        .service(probono::generate_monthly_probono_code)
        .service(probono::get_lawyer_monthly_probono_codes)
        .service(probono::validate_monthly_probono_code)
        .service(probono::use_monthly_probono_code)
        .service(probono::get_user_probono_usage)
        
        // LDK On-chain payment endpoints
        .service(ldk_handlers::generate_ldk_onchain_payment)
        .service(ldk_handlers::check_ldk_onchain_payment)
        .service(ldk_handlers::list_ldk_onchain_payments)
        .service(ldk_handlers::get_user_onchain_payments);
}