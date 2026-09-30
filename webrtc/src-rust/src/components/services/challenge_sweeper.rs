//! Periodically purges expired entries from `ChallengeStore` so an npub that requests a
//! login challenge and never completes verify doesn't leak memory forever. Reads only the
//! separate `created_at` map `get_challenge` writes to — the actual `challenges` map that
//! verify-side code reads is never restructured, only had matching keys removed here.
//! Unlike the screening/affidavit ML workers, this is a single in-memory sweep, not a DB
//! dequeue loop, so it needs no concurrency control.

use actix_web::web;
use tracing::info;

use crate::components::structs::auth::{ChallengeStore, CHALLENGE_TTL_SECS};

const SWEEP_MS: u64 = 300_000;

/// Starts the challenge-store sweeping background worker.
pub fn start_challenge_sweeper(store: web::Data<ChallengeStore>) {
    // `.max(1_000)` — a zero sweep would spin over the challenge store continuously.
    let sweep_ms = std::env::var("CHALLENGE_SWEEP_MS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(SWEEP_MS)
        .max(1_000);

    tokio::spawn(async move {
        sweeper_loop(store, sweep_ms).await;
    });
}

async fn sweeper_loop(store: web::Data<ChallengeStore>, sweep_ms: u64) {
    info!("[challenge_sweeper] worker started (sweep={}ms)", sweep_ms);
    loop {
        let removed = {
            let now = chrono::Utc::now();

            let mut created_at = store
                .created_at
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let stale_npubs: Vec<String> = created_at
                .iter()
                .filter(|(_, created)| (now - **created).num_seconds() >= CHALLENGE_TTL_SECS)
                .map(|(npub, _)| npub.clone())
                .collect();
            for npub in &stale_npubs {
                created_at.remove(npub);
            }
            drop(created_at);

            if !stale_npubs.is_empty() {
                let mut challenges = store
                    .challenges
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                for npub in &stale_npubs {
                    challenges.remove(npub);
                }
            }

            stale_npubs.len()
        };

        if removed > 0 {
            info!("[challenge_sweeper] purged {removed} expired challenge(s)");
        }

        tokio::time::sleep(std::time::Duration::from_millis(sweep_ms)).await;
    }
}
