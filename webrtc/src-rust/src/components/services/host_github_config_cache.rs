//! In-memory snapshot of the singleton `host_github_config` row -- the Host's own GitHub
//! repo + encrypted API token, dashboard-editable via `api::host_github_config`. Mirrors
//! `tab_access_cache::TabAccessCache`'s shape (RwLock snapshot, reload-on-write +
//! periodic-refresh), but caches one optional `GithubConfig` instead of a role->tabs map.
//!
//! `services::github_issue_outbox` reads `current()` fresh on every sweep rather than
//! capturing a `GithubConfig` once at startup (as the maintainer env-config path does) --
//! that's what makes a Host's PUT take effect without a backend restart.

use std::sync::{Mutex, RwLock};

use actix_web::web;
use sqlx::PgPool;
use tracing::{info, warn};

use super::github_issue::{github_config_from_row, GithubConfig};
use super::message_crypto;

pub struct HostGithubConfigCache {
    config: RwLock<Option<GithubConfig>>,
    /// Whether a config was present at the last reported reload; `None` before the first.
    reported: Mutex<Option<bool>>,
}

impl Default for HostGithubConfigCache {
    fn default() -> Self {
        Self::new()
    }
}

impl HostGithubConfigCache {
    pub fn new() -> Self {
        Self {
            config: RwLock::new(None),
            reported: Mutex::new(None),
        }
    }

    /// Full reload from the singleton `host_github_config` row. Non-fatal: a missing row, an
    /// unset repo/token, or a decrypt failure all resolve to `None` (cache reports
    /// "unconfigured") rather than an error -- an unconfigured Host repo is a normal, expected
    /// state, not a fault. Only a real `sqlx::Error` propagates, so a startup DB outage still
    /// fails loud like `TabAccessCache::reload` does.
    pub async fn reload(&self, pool: &PgPool) -> Result<(), sqlx::Error> {
        let row: Option<(Option<String>, Option<Vec<u8>>)> =
            sqlx::query_as("SELECT repo_url, api_token_enc FROM host_github_config WHERE id = 1")
                .fetch_optional(pool)
                .await?;

        let next = row.and_then(|(repo_url, token_enc)| {
            let repo_url = repo_url.filter(|s| !s.is_empty())?;
            let token_enc = token_enc?;
            let token = decrypt_token(&token_enc)?;
            github_config_from_row(&repo_url, &token)
        });

        // Reported on change only: the refresher reloads every minute, and an unconditional warn
        // buried real warnings and filled the WARN+ log snapshot attached to support tickets.
        let change = {
            let mut reported = self.reported.lock().unwrap_or_else(|p| p.into_inner());
            let change = config_change(*reported, next.is_some());
            *reported = Some(next.is_some());
            change
        };
        match change {
            Some(false) => warn!("[host_github_config] no usable Host repo/token configured -- host-targeted tickets stay pending"),
            Some(true) => info!("[host_github_config] Host repo/token configured -- host-targeted tickets will be filed"),
            None => {}
        }

        match self.config.write() {
            Ok(mut g) => *g = next,
            Err(poisoned) => *poisoned.into_inner() = next,
        }
        Ok(())
    }

    /// Synchronous, allocation-light hot path for the outbox worker's sweep loop.
    /// `GithubConfig` clones cheaply (two `String`s).
    pub fn current(&self) -> Option<GithubConfig> {
        match self.config.read() {
            Ok(g) => g.clone(),
            Err(_) => None,
        }
    }
}

/// Splits the stored `nonce || ciphertext` blob and decrypts it -- same encoding
/// `database_admin.rs`'s BTCPay API key write path uses for `btcpay_api_key_enc`.
fn decrypt_token(stored: &[u8]) -> Option<String> {
    if stored.len() <= 12 {
        return None;
    }
    let (nonce, ciphertext) = stored.split_at(12);
    let key = message_crypto::load_key().ok()?;
    message_crypto::decrypt_message(&key, ciphertext, nonce, message_crypto::ENC_VERSION).ok()
}

/// What `reload` should report: `Some(configured)` on the first load or when configured-ness
/// flips, `None` when nothing changed.
fn config_change(previous: Option<bool>, now: bool) -> Option<bool> {
    (previous != Some(now)).then_some(now)
}

/// Background refresher: converges the cache after a direct DB edit or, in a multi-process
/// deploy, another instance's PUT. A transient DB error here must never wipe a working
/// config, so it logs and keeps serving the last-known snapshot.
pub fn start_host_github_config_refresher(cache: web::Data<HostGithubConfigCache>, pool: PgPool) {
    // `.max(1)` — a zero refresh is a tight loop against the database, not a fast refresh.
    let secs = std::env::var("HOST_GITHUB_CONFIG_REFRESH_SECS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(60)
        .max(1);

    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(secs)).await;
            if let Err(e) = cache.reload(&pool).await {
                warn!(error = ?e, "[host_github_config] periodic cache refresh failed; serving last-known config");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unconfigured_cache_returns_none() {
        let cache = HostGithubConfigCache::new();
        assert!(cache.current().is_none());
    }

    #[test]
    fn decrypt_token_rejects_undersized_blob() {
        assert!(decrypt_token(&[0u8; 5]).is_none());
    }

    #[test]
    fn first_load_reports_either_state() {
        assert_eq!(config_change(None, false), Some(false));
        assert_eq!(config_change(None, true), Some(true));
    }

    #[test]
    fn unchanged_state_stays_silent() {
        assert_eq!(config_change(Some(false), false), None);
        assert_eq!(config_change(Some(true), true), None);
    }

    #[test]
    fn a_flip_is_reported() {
        assert_eq!(config_change(Some(false), true), Some(true));
        assert_eq!(config_change(Some(true), false), Some(false));
    }
}
