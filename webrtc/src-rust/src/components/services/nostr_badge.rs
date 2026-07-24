//! Server-side Nostr badge publishing (Contact Lawyers only).
//!
//! The verified-lawyer badge (kind 10777) is published from the backend at the
//! approval chokepoint — never from the client at signup — so an
//! MIL-Online-attested lawyer claim is only ever broadcast for a vetted account.
//!
//! Two-tier signing (decided): the event is **Host-authored** — signed with the
//! per-Host operator key (`HOST_OPERATOR_NSEC`), with the lawyer referenced via a
//! `p` tag. The event's own signature *is* the Host attestation (that is what a
//! verifier checks), which is the honest, federation-aligned trust model: Host A's
//! signature present and Host B's absent is meaningful for multi-homed accounts,
//! and it underpins the future Global Server Directory. The maintainer key
//! (`AUTODRAFTER_SECRET`) is reserved for Host-level directory announcements.
//!
//! Best-effort and non-fatal: any failure (unconfigured key/relays, network) is
//! logged and swallowed so it never affects the approval outcome. The platform
//! badge (DB row + image) is issued independently and remains authoritative for
//! gating; the Nostr layer is the portable, publicly-verifiable copy.

use nostr_sdk::prelude::*;
use sqlx::PgPool;
use tracing::{error, info, warn};

/// Proprietary MIL - Online attestation kind (not part of any NIP).
const BADGE_KIND: u16 = 10777;

/// Publish the Host-authored kind-10777 lawyer badge for `lawyer_npub` and write
/// the resulting event id back onto the active `account_badges` row.
///
/// Never returns an error — this is a best-effort side effect of approval.
pub async fn publish_lawyer_badge(pool: &PgPool, lawyer_npub: &str) {
    // Per-Host operator key. Absent in dev / unconfigured Hosts → skip publishing
    // (the platform badge still exists); do not fall back to any other key.
    let operator_nsec = match std::env::var("HOST_OPERATOR_NSEC") {
        Ok(v) if !v.trim().is_empty() => v,
        _ => {
            warn!("HOST_OPERATOR_NSEC not set — skipping Nostr badge publish");
            return;
        }
    };

    // Relay set must overlap the frontend's reading relays (exact URLs, incl.
    // trailing slash) or published badges won't appear after refresh. Comma-
    // separated in HOST_BADGE_RELAYS; if unset there is nowhere to publish.
    let relays: Vec<String> = std::env::var("HOST_BADGE_RELAYS")
        .unwrap_or_default()
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if relays.is_empty() {
        warn!("HOST_BADGE_RELAYS not set — skipping Nostr badge publish");
        return;
    }

    let keys = match Keys::parse(&operator_nsec) {
        Ok(k) => k,
        Err(e) => {
            error!(error = %e, "HOST_OPERATOR_NSEC is not a valid key — skipping publish");
            return;
        }
    };

    let lawyer_pubkey = match PublicKey::from_bech32(lawyer_npub) {
        Ok(pk) => pk,
        Err(e) => {
            error!(error = %e, npub = lawyer_npub, "invalid lawyer npub — skipping publish");
            return;
        }
    };

    let host_npub = keys.public_key().to_bech32().unwrap_or_default();
    let host_domain = std::env::var("HOST_DOMAIN").unwrap_or_else(|_| "localhost.test".to_string());

    // Build the Host-authored attestation tags. The event is signed by the Host
    // operator key below (that signature is the attestation).
    let tags = vec![
        Tag::public_key(lawyer_pubkey), // ["p", <lawyer hex>] — subject
        match Tag::parse(&["verified_by", &host_npub]) {
            Ok(t) => t,
            Err(e) => {
                error!(error = %e, "failed to build verified_by tag");
                return;
            }
        },
        match Tag::parse(&["attr", "role", "lawyer"]) {
            Ok(t) => t,
            Err(e) => {
                error!(error = %e, "failed to build role tag");
                return;
            }
        },
        match Tag::parse(&["Domain:", &host_domain]) {
            Ok(t) => t,
            Err(e) => {
                error!(error = %e, "failed to build domain tag");
                return;
            }
        },
    ];

    let event = match EventBuilder::new(Kind::Custom(BADGE_KIND), "", tags).to_event(&keys) {
        Ok(ev) => ev,
        Err(e) => {
            error!(error = %e, "failed to build/sign badge event");
            return;
        }
    };
    let event_id_hex = event.id.to_hex();

    // Publish to the configured relays.
    let client = Client::new(keys);
    for relay in &relays {
        if let Err(e) = client.add_relay(relay).await {
            warn!(relay = %relay, error = %e, "failed to add relay");
        }
    }
    client.connect().await;
    let publish_result = client.send_event(event).await;
    client.disconnect().await.ok();

    if let Err(e) = publish_result {
        error!(error = %e, npub = lawyer_npub, "failed to publish badge event to relays");
        return;
    }

    // Link the two layers: persist the event id on the active platform badge row.
    if let Err(e) = sqlx::query!(
        "UPDATE account_badges SET nostr_event_id = $1
         WHERE npub = $2 AND badge_type = 'lawyer' AND revoked_at IS NULL",
        event_id_hex,
        lawyer_npub
    )
    .execute(pool)
    .await
    {
        error!(error = ?e, npub = lawyer_npub, "failed to write back nostr_event_id");
        return;
    }

    info!(npub = lawyer_npub, event_id = %event_id_hex, "published lawyer badge to Nostr");
}
