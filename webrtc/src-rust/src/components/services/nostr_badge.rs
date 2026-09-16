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
//!
//! ## Additive NIP-58 dual-publish (decided, not a replacement for kind 30777)
//!
//! Kind 30777 stays authoritative and unchanged — it is the only event with
//! working revocation (see below). On top of it, this module also publishes
//! standard NIP-58 badge events so third-party Nostr clients (Damus, Amethyst,
//! etc.) can render the badge, which they never will for a proprietary kind:
//!
//! - **Kind 30009 (Badge Definition)** — one per Host, addressable on a constant
//!   `d` (`NIP58_DEFINITION_SLUG`), built by [`ensure_badge_definition`].
//!   Idempotent to republish every approval: same `d`, same content, so relays
//!   just keep the latest — a practical no-op after the first publish.
//! - **Kind 8 (Badge Award)** — one per lawyer, built by
//!   [`publish_nip58_award`]. **Not addressable.** Every send is a new,
//!   permanent event, so it is only ever sent once per lawyer (guarded by the
//!   `nip58_award_event_id` column already being set) and only on the
//!   `status == "active"` path — there is no "un-award."
//! - **Kind 30008 (Profile Badges)** — the recipient's own acceptance,
//!   published **client-side** by the lawyer with their own key
//!   (`NostrUtilsMan.ts`'s `publishProfileBadges`), referencing the coordinate
//!   this module writes back to `account_badges.nip58_badge_coordinate`. This
//!   module never builds or signs that event.
//!
//! **Revocation gap, accepted, not fixed here.** A kind-8 award cannot be
//! un-awarded — NIP-58 defines no revocation mechanism at all. A lawyer whose
//! platform badge is later revoked (`revoked_at` set, kind 30777 superseded to
//! `status: revoked`) will still have a **permanent** kind-8 award — and, if
//! they clicked Accept, a kind-30008 acceptance — visible on relays forever.
//! This is the same class of accepted gap as [`revoke_lawyer_badge`] being dead
//! code today, just larger in blast radius (a permanent non-addressable event
//! plus a third-party-rendered profile chip, instead of one stale addressable
//! event). See `docs/badges/nip58-migration-feasibility.md`'s revocation
//! section. The platform (`revoked_at`) stays authoritative for gating
//! regardless — nothing in this module's revocation gap affects access control.
//!
//! **Not the deleted C1 pattern.** C1 (fixed 2026-07-27) was the server
//! building a ready-to-sign attestation-of-role and handing it to the client to
//! sign on the server's behalf — a forgeable "sign whatever we tell you" hole.
//! The kind-30008 client-side flow is the opposite shape: the lawyer signs a
//! **self-authored acceptance event** referencing a definition and award this
//! module already published independently, under the Host operator key, with
//! no client input into their content. The client cannot fabricate an award
//! for itself — kind 8 requires `HOST_OPERATOR_NSEC`, which it never holds —
//! it can only choose to broadcast that it accepts an award that already
//! exists.

use nostr_sdk::prelude::*;
use sqlx::PgPool;
use tracing::{error, info, warn};

/// Proprietary MIL - Online attestation kind (not part of any NIP). Parameterized
/// replaceable (30000-39999) — see the module doc for why this replaced 10777.
const BADGE_KIND: u16 = 30777;

/// `d` tag on the Host's NIP-58 kind-30009 Badge Definition — constant, shared
/// by every lawyer on this Host (the definition describes the badge *type*,
/// not an individual award).
const NIP58_DEFINITION_SLUG: &str = "certified-milawyer";

/// Build (but do not send) the Host's NIP-58 kind-30009 Badge Definition.
/// Reads artwork/copy from `HOST_BADGE_NAME` / `HOST_BADGE_DESCRIPTION` /
/// `HOST_BADGE_IMAGE_URL` / `HOST_BADGE_THUMB_URL` — any of these being unset
/// skips only the NIP-58 layer (kind 30777 is unaffected). Safe to call and
/// send every approval: the `d` tag is constant, so a relay just supersedes
/// the prior definition with (typically) identical content.
fn build_badge_definition(keys: &Keys) -> Option<Event> {
    let name = std::env::var("HOST_BADGE_NAME").ok().filter(|v| !v.trim().is_empty());
    let description =
        std::env::var("HOST_BADGE_DESCRIPTION").ok().filter(|v| !v.trim().is_empty());
    let image_url = std::env::var("HOST_BADGE_IMAGE_URL").ok().filter(|v| !v.trim().is_empty());
    let thumb_url = std::env::var("HOST_BADGE_THUMB_URL").ok().filter(|v| !v.trim().is_empty());

    let (name, description, image_url) = match (name, description, image_url) {
        (Some(n), Some(d), Some(i)) => (n, d, i),
        _ => {
            warn!("HOST_BADGE_NAME/DESCRIPTION/IMAGE_URL not fully set — skipping NIP-58 publish");
            return None;
        }
    };

    let thumbnails = thumb_url
        .map(|url| vec![(UncheckedUrl::from(url), Some(ImageDimensions::new(254, 254)))])
        .unwrap_or_default();

    let builder = EventBuilder::define_badge(
        NIP58_DEFINITION_SLUG,
        Some(name.as_str()),
        Some(description.as_str()),
        Some(UncheckedUrl::from(image_url)),
        Some(ImageDimensions::new(1024, 1024)),
        thumbnails,
    );

    match builder.to_event(keys) {
        Ok(ev) => Some(ev),
        Err(e) => {
            error!(error = %e, "failed to build/sign NIP-58 badge definition");
            None
        }
    }
}

/// Build (but do not send) the Host's NIP-58 kind-8 Badge Award for
/// `lawyer_pubkey`, referencing `definition`. Not addressable — the caller
/// must only send this once per lawyer, ever (see the module doc).
fn build_badge_award(keys: &Keys, definition: &Event, lawyer_pubkey: PublicKey) -> Option<Event> {
    let builder = match EventBuilder::award_badge(definition, vec![Tag::public_key(lawyer_pubkey)]) {
        Ok(b) => b,
        Err(e) => {
            error!(error = %e, "failed to build NIP-58 badge award");
            return None;
        }
    };
    match builder.to_event(keys) {
        Ok(ev) => Some(ev),
        Err(e) => {
            error!(error = %e, "failed to sign NIP-58 badge award");
            None
        }
    }
}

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
    let client = Client::new(keys.clone());
    for relay in &relays {
        if let Err(e) = client.add_relay(relay).await {
            warn!(relay = %relay, error = %e, "failed to add relay");
        }
    }
    client.connect().await;
    let publish_result = client.send_event(event).await;

    if let Err(e) = publish_result {
        error!(error = %e, npub = lawyer_npub, "failed to publish badge event to relays");
        client.disconnect().await.ok();
        return;
    }

    // NIP-58 dual-publish, additive to the kind-30777 event above — see the
    // module doc. Only attempted on the "active" path: a kind-8 award cannot
    // be un-awarded, so there is nothing to (re)send on "revoked".
    let mut nip58_award_event_id: Option<String> = None;
    let mut nip58_badge_coordinate: Option<String> = None;
    if status == "active" {
        let already_awarded: Option<bool> = sqlx::query_scalar!(
            "SELECT nip58_award_event_id IS NOT NULL AS \"has_award!\"
             FROM account_badges
             WHERE npub = $1 AND badge_type = 'lawyer' AND revoked_at IS NULL",
            lawyer_npub
        )
        .fetch_optional(pool)
        .await
        .unwrap_or(None);

        if let Some(definition) = build_badge_definition(&keys) {
            if client.send_event(definition.clone()).await.is_ok() {
                nip58_badge_coordinate = Some(
                    Coordinate::new(Kind::BadgeDefinition, keys.public_key())
                        .identifier(NIP58_DEFINITION_SLUG)
                        .to_string(),
                );

                if already_awarded != Some(true) {
                    if let Some(award) = build_badge_award(&keys, &definition, lawyer_pubkey) {
                        let award_id_hex = award.id.to_hex();
                        match client.send_event(award).await {
                            Ok(_) => nip58_award_event_id = Some(award_id_hex),
                            Err(e) => error!(error = %e, npub = lawyer_npub, "failed to publish NIP-58 badge award"),
                        }
                    }
                }
            } else {
                warn!(npub = lawyer_npub, "failed to publish NIP-58 badge definition — skipping award");
            }
        }
    }

    client.disconnect().await.ok();

    // Link the layers: persist event ids on the active platform badge row.
    // COALESCE preserves nip58_award_event_id/nip58_badge_coordinate already
    // set from a prior approval (e.g. this call is a "revoked" republish, or
    // NIP-58 env vars are unset this time but were set previously).
    if let Err(e) = sqlx::query!(
        "UPDATE account_badges
         SET nostr_event_id = $1,
             nip58_award_event_id = COALESCE($3, nip58_award_event_id),
             nip58_badge_coordinate = COALESCE($4, nip58_badge_coordinate)
         WHERE npub = $2 AND badge_type = 'lawyer' AND revoked_at IS NULL",
        event_id_hex,
        lawyer_npub,
        nip58_award_event_id,
        nip58_badge_coordinate,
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
