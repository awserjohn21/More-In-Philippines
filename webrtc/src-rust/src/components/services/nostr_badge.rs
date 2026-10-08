//! Server-side Nostr badge publishing (Contact Lawyers only).
//!
//! The verified-lawyer badge is published from the backend at the approval
//! chokepoint — never from the client at signup — so an MoreInLaw-attested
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
//! MoreInLaw instances (including white-labelled ones under a firm's own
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
//! `active` events carry a NIP-40 `["expiration", <unix>]` tag: `last_renewed_at` plus the
//! renewal window (`services::lawyer_renewal`). `revoked` events never expire.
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
//! The platform badge (DB row + image) is issued independently and remains
//! authoritative for gating; the Nostr layer is the portable, publicly-verifiable
//! copy.
//!
//! **Delivery is retried, not fire-and-forget.** `approve_lawyer`/`badge_request`
//! no longer call this module's publish function directly and inline with
//! approval — that used to mean a misconfigured key/relay set, or a transient
//! relay failure at that exact moment, silently and permanently lost the Nostr
//! publish with no retry. `attempt_account_badge` now only creates the
//! `account_badges` row (`nostr_delivery_status` defaults to `'pending'`), and
//! `services::nostr_badge_outbox` is the sole caller of [`try_publish_badge`],
//! polling for pending/failed rows and retrying with exponential backoff —
//! exactly the pattern `services::github_issue_outbox` already uses for ticket
//! filing. This module still never blocks or fails the approval request itself;
//! it just no longer needs to swallow the *retry* problem too.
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

use super::lawyer_renewal::{badge_expiration_unix, renewal_window_secs};
use super::nostr_keys::host_operator_keys;

/// Proprietary MoreInLaw attestation kind (not part of any NIP). Parameterized
/// replaceable (30000-39999) — see the module doc for why this replaced 10777.
const BADGE_KIND: u16 = 30777;

/// `d` tag on the Host's NIP-58 kind-30009 Badge Definition — constant, shared
/// by every lawyer on this Host (the definition describes the badge *type*,
/// not an individual award).
const NIP58_DEFINITION_SLUG: &str = "certified-moreinlawyer";

/// Build (but do not send) the Host's NIP-58 kind-30009 Badge Definition.
/// Reads artwork/copy from `HOST_BADGE_NAME` / `HOST_BADGE_DESCRIPTION` /
/// `HOST_BADGE_IMAGE_URL` / `HOST_BADGE_THUMB_URL` — any of these being unset
/// skips only the NIP-58 layer (kind 30777 is unaffected). Safe to call and
/// send every approval: the `d` tag is constant, so a relay just supersedes
/// the prior definition with (typically) identical content.
fn build_badge_definition(keys: &Keys) -> Option<Event> {
    let name = std::env::var("HOST_BADGE_NAME")
        .ok()
        .filter(|v| !v.trim().is_empty());
    let description = std::env::var("HOST_BADGE_DESCRIPTION")
        .ok()
        .filter(|v| !v.trim().is_empty());
    let image_url = std::env::var("HOST_BADGE_IMAGE_URL")
        .ok()
        .filter(|v| !v.trim().is_empty());
    let thumb_url = std::env::var("HOST_BADGE_THUMB_URL")
        .ok()
        .filter(|v| !v.trim().is_empty());

    let (name, description, image_url) = match (name, description, image_url) {
        (Some(n), Some(d), Some(i)) => (n, d, i),
        _ => {
            warn!("HOST_BADGE_NAME/DESCRIPTION/IMAGE_URL not fully set — skipping NIP-58 publish");
            return None;
        }
    };

    let thumbnails = thumb_url
        .map(|url| {
            vec![(
                UncheckedUrl::from(url),
                Some(ImageDimensions::new(254, 254)),
            )]
        })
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
    let builder = match EventBuilder::award_badge(definition, vec![Tag::public_key(lawyer_pubkey)])
    {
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

/// Why a delivery attempt didn't produce a published badge, and what the caller
/// (the outbox worker) should do about it.
pub enum BadgeError {
    /// `HOST_OPERATOR_NSEC` or `HOST_BADGE_RELAYS` isn't configured. Not a
    /// delivery failure — there's nowhere to publish yet — so the outbox
    /// reverts the row to `pending` without burning an attempt or backing off.
    Unconfigured,
    /// Will never succeed on retry (e.g. a malformed npub, or event
    /// build/signing failure — both deterministic). The outbox abandons
    /// immediately rather than retrying something that can't change.
    Permanent(String),
    /// Transient — a relay/network failure. The outbox retries with backoff.
    Retryable(String),
}

/// Result of a successful publish, for the caller to persist.
pub struct PublishedBadge {
    pub event_id: String,
    pub nip58_award_event_id: Option<String>,
    pub nip58_badge_coordinate: Option<String>,
}

/// Build, sign, and publish (or supersede) the Host-authored, addressable
/// lawyer badge for `lawyer_npub` with `status`. Does not touch the database
/// except to check whether a NIP-58 award was already sent — callers persist
/// the result via [`record_publish_success`].
pub async fn try_publish_badge(
    pool: &PgPool,
    lawyer_npub: &str,
    status: &str,
) -> Result<PublishedBadge, BadgeError> {
    // Per-Host operator key. Absent in dev / unconfigured Hosts → nowhere to
    // publish yet (the platform badge still exists); do not fall back to any
    // other key.
    let keys = host_operator_keys().ok_or(BadgeError::Unconfigured)?;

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
        return Err(BadgeError::Unconfigured);
    }

    let lawyer_pubkey = PublicKey::from_bech32(lawyer_npub)
        .map_err(|e| BadgeError::Permanent(format!("invalid lawyer npub: {e}")))?;

    // Build the Host-authored attestation tags. The event is signed by the Host
    // operator key below (that signature is the attestation — no separate
    // `verified_by` tag needed). `d` is the lawyer's raw hex pubkey: it is
    // already public (served unauthenticated at GET /db_api/lawyers), so there
    // is nothing gained by blinding it, and keeping it raw preserves standard
    // `#d`/`#p` relay-filter lookups. This is the tag that makes the event
    // addressable — see the module doc for why that matters.
    let lawyer_hex = lawyer_pubkey.to_hex();
    let role_tag = Tag::parse(&["attr", "role", "lawyer"])
        .map_err(|e| BadgeError::Permanent(format!("failed to build role tag: {e}")))?;
    let status_tag = Tag::parse(&["status", status])
        .map_err(|e| BadgeError::Permanent(format!("failed to build status tag: {e}")))?;
    let mut tags = vec![
        Tag::identifier(lawyer_hex.clone()), // ["d", <lawyer hex>] — per-(Host,lawyer) slot
        Tag::public_key(lawyer_pubkey),      // ["p", <lawyer hex>] — subject, standard lookup
        role_tag,
        status_tag,
    ];
    // ["x", <reviewed hash>] of the latest approved submission, on `revoked` too: lets anyone
    // holding the original files confirm they are what was approved. Absent for lawyers
    // approved before encrypted submissions. A read error retries: publishing without the tag
    // would replace an event that has it.
    let reviewed = latest_reviewed_hash(pool, lawyer_npub)
        .await
        .map_err(|e| BadgeError::Retryable(format!("failed to read reviewed hash: {e}")))?;
    if let Some(hash) = reviewed {
        let x_tag = Tag::parse(&["x", &hash])
            .map_err(|e| BadgeError::Permanent(format!("failed to build x tag: {e}")))?;
        tags.push(x_tag);
    }

    // NIP-40 expiration on active badges: renewal window from the last signed-challenge login,
    // so a lawyer who stops logging in drops off relays' view of the badge on their own.
    if status == "active" {
        let renewed: Option<chrono::DateTime<chrono::Utc>> = sqlx::query_scalar(
            "SELECT lar.last_renewed_at FROM lawyer_approval_requests lar
             JOIN users u ON u.id = lar.user_id WHERE u.npub = $1",
        )
        .bind(lawyer_npub)
        .fetch_optional(pool)
        .await
        .map_err(|e| BadgeError::Retryable(format!("failed to read last_renewed_at: {e}")))?
        .flatten();
        let base = renewed.unwrap_or_else(chrono::Utc::now).timestamp();
        let expires = badge_expiration_unix(base, renewal_window_secs());
        let exp_tag = Tag::parse(&["expiration", &expires.to_string()])
            .map_err(|e| BadgeError::Permanent(format!("failed to build expiration tag: {e}")))?;
        tags.push(exp_tag);
    }

    let event = EventBuilder::new(Kind::Custom(BADGE_KIND), "", tags)
        .to_event(&keys)
        .map_err(|e| BadgeError::Permanent(format!("failed to build/sign badge event: {e}")))?;
    let event_id_hex = event.id.to_hex();

    // Publish to the configured relays.
    let client = Client::new(keys.clone());
    for relay in &relays {
        if let Err(e) = client.add_relay(relay).await {
            warn!(relay = %relay, error = %e, "failed to add relay");
        }
    }
    client.connect().await;

    if let Err(e) = client.send_event(event).await {
        client.disconnect().await.ok();
        return Err(BadgeError::Retryable(format!(
            "failed to publish badge event to relays: {e}"
        )));
    }

    // NIP-58 dual-publish, additive to the kind-30777 event above — see the
    // module doc. Only attempted on the "active" path: a kind-8 award cannot
    // be un-awarded, so there is nothing to (re)send on "revoked". Failures
    // here are logged but don't fail the overall publish — kind 30777 above
    // already succeeded and is what gates everything.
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
                            Err(e) => {
                                error!(error = %e, npub = lawyer_npub, "failed to publish NIP-58 badge award")
                            }
                        }
                    }
                }
            } else {
                warn!(
                    npub = lawyer_npub,
                    "failed to publish NIP-58 badge definition — skipping award"
                );
            }
        }
    }

    client.disconnect().await.ok();

    info!(npub = lawyer_npub, event_id = %event_id_hex, status, "published lawyer badge to Nostr");
    Ok(PublishedBadge {
        event_id: event_id_hex,
        nip58_award_event_id,
        nip58_badge_coordinate,
    })
}

/// `reviewed_hash` of the lawyer's most recently approved submission, if it has one.
async fn latest_reviewed_hash(
    pool: &PgPool,
    lawyer_npub: &str,
) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar::<_, String>(
        "SELECT s.reviewed_hash
           FROM affidavit_screening_submissions s
           JOIN users u ON u.id = s.lawyer_id
          WHERE u.npub = $1 AND s.status = 'approved' AND s.reviewed_hash IS NOT NULL
          ORDER BY s.updated_at DESC
          LIMIT 1",
    )
    .bind(lawyer_npub)
    .fetch_optional(pool)
    .await
}

/// Persists a successful [`try_publish_badge`] result onto the active
/// `account_badges` row and marks it delivered. COALESCE preserves
/// `nip58_award_event_id`/`nip58_badge_coordinate` already set from a prior
/// attempt (e.g. this call is a "revoked" republish, or NIP-58 env vars are
/// unset this time but were set previously).
pub async fn record_publish_success(
    pool: &PgPool,
    lawyer_npub: &str,
    published: &PublishedBadge,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        "UPDATE account_badges
         SET nostr_event_id = $1,
             nip58_award_event_id = COALESCE($3, nip58_award_event_id),
             nip58_badge_coordinate = COALESCE($4, nip58_badge_coordinate),
             nostr_delivery_status = 'delivered',
             nostr_last_error = NULL
         WHERE npub = $2 AND badge_type = 'lawyer' AND revoked_at IS NULL",
        published.event_id,
        lawyer_npub,
        published.nip58_award_event_id,
        published.nip58_badge_coordinate,
    )
    .execute(pool)
    .await?;
    Ok(())
}

/// Re-publish the same addressable event with `status: revoked`, superseding the
/// active-status event on every conforming relay. Not yet wired to a caller —
/// there is no lawyer badge revocation entrypoint today — but the addressable
/// kind exists specifically so this becomes possible without any further schema
/// or event-shape change once one is added. Unlike the `active` path, this is
/// still a direct best-effort call (never returns an error) rather than routed
/// through `services::nostr_badge_outbox` — nothing calls it yet, so there's no
/// real reliability requirement to build for.
#[allow(dead_code)]
pub async fn revoke_lawyer_badge(pool: &PgPool, lawyer_npub: &str) {
    match try_publish_badge(pool, lawyer_npub, "revoked").await {
        Ok(published) => {
            if let Err(e) = record_publish_success(pool, lawyer_npub, &published).await {
                error!(error = ?e, npub = lawyer_npub, "failed to write back revoked badge event id");
            }
        }
        Err(BadgeError::Unconfigured) => {
            warn!(
                npub = lawyer_npub,
                "Nostr badge revoke skipped: not configured"
            );
        }
        Err(BadgeError::Permanent(msg)) | Err(BadgeError::Retryable(msg)) => {
            error!(npub = lawyer_npub, error = %msg, "failed to publish revoked badge to Nostr");
        }
    }
}
