// Library crate for paywall so integration tests (and other bins) can
// access internal modules like `services`, `config`, etc.
//
// The module structure mirrors `src/main.rs`.

pub mod auth;
pub mod config;
pub mod database;
pub mod encrypt;
pub mod errors;
pub mod handlers;
pub mod models;
pub mod payments_gate;
pub mod services;
pub mod utils;
