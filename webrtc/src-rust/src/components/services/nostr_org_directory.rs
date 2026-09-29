//! Server-side publishing of the proprietary kind-30778 "org directory" event — a
//! **maintainer-signed** ("this npub is a legitimate MoreInLaw Host") announcement, completing
//! the two-tier signing model described in `webrtc/docs/badges/lawyer-badge-architecture.md`
//! (per-lawyer badges are Host-signed, kind 30777; this directory entry is maintainer-signed).
//!
//! Lets a verifier chain: directory event (maintainer pubkey, `d = HOST_ORG_SLUG`) -> `p` tag ->
//! this Host's operator pubkey -> that Host's kind-30777 lawyer badges.
//!
//! Same trigger/error-surfacing model as the kind-30000 host-group roster
//! (`nostr_roster.rs`): admin-triggered via `POST /superadmin/host_group/directory/republish`,
//! failures returned as `ApiError` rather than merely logged.

use nostr_sdk::prelude::*;
use sqlx::PgPool;
use tracing::error;

use super::nostr_keys::{host_operator_keys, maintainer_keys};
use crate::components::errors::ApiError;

/// Proprietary, addressable (30000-39999) — see the module doc.
const ORG_DIRECTORY_KIND: u16 = 30778;

/// Builds, signs (with the maintainer key), and publishes the kind-30778 org directory event,
/// then records the result in `host_org_directory_state`. Returns the published event id.
///
/// Returns `ApiError::Internal` if the maintainer key, Host operator key, org identity env vars,
/// or relay list aren't configured, or if signing/publishing fails.
pub async fn publish_host_org_directory(
    pool: &PgPool,
    actor_user_id: i32,
) -> Result<String, ApiError> {
    let maintainer = maintainer_keys().ok_or_else(|| {
        ApiError::Internal(
            "Maintainer key is not configured (AUTODRAFTER_SECRET unset or invalid).".to_string(),
        )
    })?;

    let host_keys = host_operator_keys().ok_or_else(|| {
        ApiError::Internal(
            "Host operator key is not configured (HOST_OPERATOR_NSEC unset or invalid)."
                .to_string(),
        )
    })?;

    let slug = require_env("HOST_ORG_SLUG")?;
    let name = require_env("HOST_ORG_NAME")?;
    let url = require_env("HOST_ORG_URL")?;

    let relays: Vec<String> = std::env::var("HOST_BADGE_RELAYS")
        .unwrap_or_default()
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if relays.is_empty() {
        return Err(ApiError::Internal(
            "HOST_BADGE_RELAYS is not configured — nowhere to publish the org directory entry."
                .to_string(),
        ));
    }

    let name_tag = Tag::parse(&["name", &name]).map_err(|e| {
        error!(error = %e, "[HOST_ORG_DIRECTORY] failed to build name tag");
        ApiError::Internal("Failed to build the org directory event.".to_string())
    })?;
    let url_tag = Tag::parse(&["url", &url]).map_err(|e| {
        error!(error = %e, "[HOST_ORG_DIRECTORY] failed to build url tag");
        ApiError::Internal("Failed to build the org directory event.".to_string())
    })?;

    let tags = vec![
        Tag::identifier(slug.clone()), // ["d", <org slug>] — one slot per org
        // ["p", <Host operator pubkey>] — links to the badges this Host signs
        Tag::public_key(host_keys.public_key()),
        name_tag,
        url_tag,
    ];

    let content = serde_json::json!({ "name": name, "url": url }).to_string();

    let event = EventBuilder::new(Kind::Custom(ORG_DIRECTORY_KIND), content, tags)
        .to_event(&maintainer)
        .map_err(|e| {
            error!(error = %e, "[HOST_ORG_DIRECTORY] failed to build/sign directory event");
            ApiError::Internal("Failed to build the org directory event.".to_string())
        })?;
    let event_id_hex = event.id.to_hex();

    let client = Client::new(maintainer.clone());
    for relay in &relays {
        if let Err(e) = client.add_relay(relay).await {
            tracing::warn!(relay = %relay, error = %e, "[HOST_ORG_DIRECTORY] failed to add relay");
        }
    }
    client.connect().await;
    let publish_result = client.send_event(event).await;
    client.disconnect().await.ok();

    if let Err(e) = publish_result {
        error!(error = %e, "[HOST_ORG_DIRECTORY] failed to publish directory event to relays");
        return Err(ApiError::Internal(
            "Failed to publish the org directory entry to relays.".to_string(),
        ));
    }

    sqlx::query!(
        "UPDATE host_org_directory_state
         SET last_event_id = $1, last_published_at = NOW(), updated_by_user_id = $2
         WHERE id = 1",
        event_id_hex,
        actor_user_id,
    )
    .execute(pool)
    .await
    .map_err(|e| {
        error!(error = ?e, "[HOST_ORG_DIRECTORY] failed to update directory state");
        ApiError::Db(e)
    })?;

    Ok(event_id_hex)
}

fn require_env(key: &str) -> Result<String, ApiError> {
    match std::env::var(key) {
        Ok(v) if !v.trim().is_empty() => Ok(v),
        _ => Err(ApiError::Internal(format!(
            "{key} is not configured — required to publish the org directory entry."
        ))),
    }
}
