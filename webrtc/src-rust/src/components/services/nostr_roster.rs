//! Server-side publishing of the NIP-51 kind-30000 "host group roster" (Follow Set) — a
//! Host-signed, publicly-readable list of this Host's staff and lawyers (`role` of
//! `lawyer`, `paralegal` or `host`; clients are deliberately excluded), as discovery/
//! membership metadata for a future MLS-based host-group chat feature (not built yet — this
//! module only covers the roster layer). Clients were never meant to be members of that chat,
//! and including them would churn the roster on every client signup for no benefit — narrowed
//! 2026-09-25 (was originally every non-deactivated account, any role).
//!
//! Signing and relay model exactly mirror the kind-30777 lawyer badge (`nostr_badge.rs`):
//! signed with `HOST_OPERATOR_NSEC`, published to `HOST_BADGE_RELAYS`. No new env vars.
//!
//! Two ways to trigger a republish:
//! - **Automatic**, via `sync_host_group_roster()` — fire-and-forget, called from the same
//!   account-lifecycle chokepoints that already issue badges (lawyer approval, paralegal
//!   invite redemption) plus account deactivation/reactivation, since those are the only
//!   places staff/lawyer membership actually changes. Errors are logged, never propagated —
//!   an automatic trigger must not block the account action that caused it.
//! - **Manual**, via `publish_host_group_roster()` directly — a Super Admin action
//!   (`POST /host/organization/roster/republish`) that needs to see whether it actually
//!   worked, so failures are returned as `ApiError`, not just logged. Serves as a backfill/
//!   force-refresh, not the primary mechanism now that automatic triggers cover it.
//!
//! Membership is a pure projection of Postgres at publish time (there is no separate
//! roster-membership table to keep in sync). `host_group_roster_state` (migration 068) only
//! remembers the outcome of the last publish (event id, timestamp, member count) so the admin
//! panel can show that without a relay round-trip.
//!
//! See `webrtc/docs/nostr/nostr-nips-and-kinds.md` for the full kind/NIP inventory, including
//! the note on kind 30000 already being (mis)used by the experimental WebRTC-signaling path.

use nostr_sdk::prelude::*;
use sqlx::PgPool;
use tracing::{error, warn};

use super::nostr_keys::host_operator_keys;
use crate::components::errors::ApiError;
use crate::components::structs::host_group_roster::HostGroupRosterMember;

/// NIP-51 Follow Set. Addressable (30000-39999) — see the module doc.
const ROSTER_KIND: u16 = 30000;

/// Fixed `d` tag: the Host operator's own pubkey already scopes this roster to "this
/// instance," so there is no need for a per-roster identifier here.
const ROSTER_D_TAG: &str = "host-group";

/// Every non-deactivated staff/lawyer account on this Host — clients excluded (see module
/// doc). `npub` is `NOT NULL` on every row, so no filter beyond role + `deactivated_at` is
/// needed. Shared by the publisher and the count, so the admin panel's number is exactly who
/// the next publish would list.
const ROSTER_MEMBER_FILTER: &str =
    "deactivated_at IS NULL AND role IN ('lawyer', 'paralegal', 'host')";

/// Every current member, in id order, as the publish lists them.
pub async fn fetch_roster_members(pool: &PgPool) -> Result<Vec<HostGroupRosterMember>, ApiError> {
    sqlx::query_as::<_, HostGroupRosterMember>(&format!(
        "SELECT id AS user_id, npub FROM users WHERE {ROSTER_MEMBER_FILTER} ORDER BY id"
    ))
    .fetch_all(pool)
    .await
    .map_err(|e| {
        error!(error = ?e, "[HOST_GROUP_ROSTER] failed to fetch roster members");
        ApiError::Db(e)
    })
}

/// How many accounts the roster holds right now, for the Host's Group Roster panel.
pub async fn count_roster_members(pool: &PgPool) -> Result<i64, ApiError> {
    sqlx::query_scalar::<_, i64>(&format!(
        "SELECT COUNT(*) FROM users WHERE {ROSTER_MEMBER_FILTER}"
    ))
    .fetch_one(pool)
    .await
    .map_err(|e| {
        error!(error = ?e, "[HOST_GROUP_ROSTER] failed to count roster members");
        ApiError::Db(e)
    })
}

/// Best-effort republish for automatic account-lifecycle triggers (lawyer approval, paralegal
/// invite redemption, deactivation/reactivation) — never propagates an error, since none of
/// those actions should fail on account of a Nostr publish. Mirrors
/// `badge_issuance::attempt_account_badge`'s fire-and-forget philosophy.
pub async fn sync_host_group_roster(pool: &PgPool, actor_user_id: i32) {
    if let Err(e) = publish_host_group_roster(pool, actor_user_id).await {
        warn!(error = ?e, "[HOST_GROUP_ROSTER] automatic republish failed (non-fatal)");
    }
}

/// Builds, signs, and publishes the kind-30000 roster event listing every current member as a
/// `p` tag, then records the result in `host_group_roster_state`. Returns the published event
/// id and member count on success.
///
/// Returns `ApiError::Internal` if the Host key or relay list isn't configured, or if signing
/// fails — this is admin-triggered, so unlike badge publishing, the caller (and the admin) do
/// need to know it didn't work.
pub async fn publish_host_group_roster(
    pool: &PgPool,
    actor_user_id: i32,
) -> Result<(String, i32), ApiError> {
    let keys = host_operator_keys().ok_or_else(|| {
        ApiError::Internal(
            "Host operator key is not configured (HOST_OPERATOR_NSEC unset or invalid)."
                .to_string(),
        )
    })?;

    let relays: Vec<String> = std::env::var("HOST_BADGE_RELAYS")
        .unwrap_or_default()
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if relays.is_empty() {
        return Err(ApiError::Internal(
            "HOST_BADGE_RELAYS is not configured — nowhere to publish the roster.".to_string(),
        ));
    }

    let members = fetch_roster_members(pool).await?;

    let mut tags = vec![Tag::identifier(ROSTER_D_TAG)];
    for member in &members {
        match PublicKey::from_bech32(&member.npub) {
            Ok(pk) => tags.push(Tag::public_key(pk)),
            Err(e) => {
                warn!(error = %e, npub = %member.npub, "[HOST_GROUP_ROSTER] skipping invalid npub");
            }
        }
    }

    let event = EventBuilder::new(Kind::Custom(ROSTER_KIND), "", tags)
        .to_event(&keys)
        .map_err(|e| {
            error!(error = %e, "[HOST_GROUP_ROSTER] failed to build/sign roster event");
            ApiError::Internal("Failed to build the roster event.".to_string())
        })?;
    let event_id_hex = event.id.to_hex();

    let client = Client::new(keys.clone());
    for relay in &relays {
        if let Err(e) = client.add_relay(relay).await {
            warn!(relay = %relay, error = %e, "[HOST_GROUP_ROSTER] failed to add relay");
        }
    }
    client.connect().await;
    let publish_result = client.send_event(event).await;
    client.disconnect().await.ok();

    if let Err(e) = publish_result {
        error!(error = %e, "[HOST_GROUP_ROSTER] failed to publish roster event to relays");
        return Err(ApiError::Internal(
            "Failed to publish the roster to relays.".to_string(),
        ));
    }

    let member_count = members.len() as i32;
    sqlx::query!(
        "UPDATE host_group_roster_state
         SET last_event_id = $1, last_published_at = NOW(), member_count = $2, updated_by_user_id = $3
         WHERE id = 1",
        event_id_hex,
        member_count,
        actor_user_id,
    )
    .execute(pool)
    .await
    .map_err(|e| {
        error!(error = ?e, "[HOST_GROUP_ROSTER] failed to update roster state");
        ApiError::Db(e)
    })?;

    Ok((event_id_hex, member_count))
}
