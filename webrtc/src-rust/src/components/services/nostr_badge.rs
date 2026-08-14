//! Server-side Nostr badge publishing (Contact Lawyers only).
//!
//! The verified-lawyer badge is published from the backend at the approval
//! chokepoint — never from the client at signup — so an MIL-Online-attested
//! lawyer claim is only ever broadcast for a vetted account.
//!
//! Two-tier signing (decided): the event is **Host-authored** — signed with the
//! per-Host operator key (`HOST_OPERATOR_NSEC`), with the lawyer referenced via a
//! `p` tag. The event's own signature *is* the Host attestation (that is what a
//! verifier checks), which is the honest, federation-aligned trust model: Host A's
//! signature present and Host B's absent is meaningful for multi-homed accounts,
//! and it underpins the future Global Server Directory. The maintainer key
//! (`AUTODRAFTER_SECRET`) is reserved for Host-level directory announcements.
//!
//! Proprietary kind, closed federation (decided 2026-07-27): the Global Server
//! Directory and lawyer multi-homing are designed to work only between
//! MIL - Online instances (including white-labelled ones under a firm's own
//! branding), so this event being unrecognised by third-party Nostr apps is
//! intentional, not a gap to migrate away via NIP-58.
//!
//! **BADGE_KIND is 30777, not the original 10777** (fixed 2026-07-27, never
//! having successfully published before this fix — see below). Kinds 10000-19999
//! are NIP-01 *replaceable*: a relay keeps only the latest event per
//! `(pubkey, kind)`. Every lawyer badge shares the same author (the Host operator
//! key) and the same kind, so under 10777 every Host could have at most ONE live
//! lawyer badge on the relays — approving a second lawyer would silently evict
//! the first lawyer's attestation. 30000-39999 is *parameterized*-replaceable:
//! relays key on `(pubkey, kind, d)`, so the `["d", <lawyer hex>]` tag below
//! gives each (Host, lawyer) pair its own slot. This is a NIP-01 addressable-kind
//! mechanic, not a NIP-58 adoption — the kind stays proprietary and closed.
//!
//! Being addressable also gives revocation real teeth: re-publishing to the same
//! `(pubkey, kind, d)` *supersedes* the prior event on every conforming relay, so
//! the `["status", "active"|"revoked"]` tag lets a verifier read current state
//! rather than trusting the event's mere existence — the architecture doc's own
//! stated verification requirement. Nostr has no reliable delete (NIP-09 is
//! advisory), so this in-band supersession is the closest thing to real
//! revocation this layer can offer; the platform (`revoked_at`) stays
//! authoritative for gating regardless.
//!
//! The `verified_by` and `Domain:` tags from the original event were dropped:
//! `verified_by` is redundant (the event's own signature already is the
//! attestation) and `Domain:` was the one tag adding disclosure beyond what
//! `GET /db_api/lawyers` already serves unauthenticated (see
//! `lawyer-badge-architecture.md`'s Nostr Badge Layer section for the full
//! privacy assessment) — both are permanent once published, so dropped fields
//! never accidentally leak.
//!
//! Best-effort and non-fatal: any failure (unconfigured key/relays, network) is
//! logged and swallowed so it never affects the approval outcome. The platform
//! badge (DB row + image) is issued independently and remains authoritative for
//! gating; the Nostr layer is the portable, publicly-verifiable copy.

use nostr_sdk::prelude::*;
use sqlx::PgPool;
use tracing::{error, info, warn};

/// Proprietary MIL - Online attestation kind (not part of any NIP). Parameterized
/// replaceable (30000-39999) — see the module doc for why this replaced 10777.
const BADGE_KIND: u16 = 30777;

/// Publish (or supersede) the Host-authored, addressable lawyer badge for
/// `lawyer_npub` with `status`, and write the resulting event id back onto the
/// active `account_badges` row.
///
/// Never returns an error — this is a best-effort side effect of approval.
async fn publish_lawyer_badge_with_status(pool: &PgPool, lawyer_npub: &str, status: &str) {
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

    // Build the Host-authored attestation tags. The event is signed by the Host
    // operator key below (that signature is the attestation — no separate
    // `verified_by` tag needed). `d` is the lawyer's raw hex pubkey: it is
    // already public (served unauthenticated at GET /db_api/lawyers), so there
    // is nothing gained by blinding it, and keeping it raw preserves standard
    // `#d`/`#p` relay-filter lookups. This is the tag that makes the event
    // addressable — see the module doc for why that matters.
    let lawyer_hex = lawyer_pubkey.to_hex();
    let tags = vec![
        Tag::identifier(lawyer_hex.clone()), // ["d", <lawyer hex>] — per-(Host,lawyer) slot
        Tag::public_key(lawyer_pubkey),      // ["p", <lawyer hex>] — subject, standard lookup
        match Tag::parse(&["attr", "role", "lawyer"]) {
            Ok(t) => t,
            Err(e) => {
                error!(error = %e, "failed to build role tag");
                return;
            }
        },
        match Tag::parse(&["status", status]) {
            Ok(t) => t,
            Err(e) => {
                error!(error = %e, "failed to build status tag");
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

    info!(npub = lawyer_npub, event_id = %event_id_hex, status, "published lawyer badge to Nostr");
}

/// Publish the lawyer badge as `status: active`. Called from the `approve_lawyer`
/// success arm alongside the platform-layer `attempt_account_badge`.
pub async fn publish_lawyer_badge(pool: &PgPool, lawyer_npub: &str) {
    publish_lawyer_badge_with_status(pool, lawyer_npub, "active").await;
}

/// Re-publish the same addressable event with `status: revoked`, superseding the
/// active-status event on every conforming relay. Not yet wired to a caller —
/// there is no lawyer badge revocation entrypoint today — but the addressable
/// kind exists specifically so this becomes possible without any further schema
/// or event-shape change once one is added.
#[allow(dead_code)]
pub async fn revoke_lawyer_badge(pool: &PgPool, lawyer_npub: &str) {
    publish_lawyer_badge_with_status(pool, lawyer_npub, "revoked").await;
}
