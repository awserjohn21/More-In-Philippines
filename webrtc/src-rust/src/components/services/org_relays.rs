//! Where organizations meet on Nostr: the relays every server reads registrations and directory
//! entries from, and publishing signed events to them. With no relay configured an organization
//! cannot apply to the directory or be found by others, and the action says
//! "REGISTRY_RELAYS or HOST_BADGE_RELAYS is not configured — nowhere to publish."
//!
//! This runs when the user applies to the directory, when federation publishes this
//! organization's lists, and when the directory page loads. Users would report an organization
//! that never appears to others.

use nostr_sdk::prelude::*;

/// The maintainer-signed "this is a genuine MoreInLaw organization" entry. Proprietary,
/// addressable (30000-39999); see `webrtc/docs/nostr/nostr-nips-and-kinds.md`.
pub use moreinlaw_kernel::params::ORG_DIRECTORY_KIND;

/// Relays the maintainer reads registrations from and publishes entries to: `REGISTRY_RELAYS`,
/// or the Host badge relays when that is not set.
pub fn registry_relays_from<F>(get: F) -> Vec<String>
where
    F: Fn(&str) -> Option<String>,
{
    let list = |key: &str| -> Vec<String> {
        get(key)
            .unwrap_or_default()
            .split(',')
            .map(|r| r.trim().to_string())
            .filter(|r| !r.is_empty())
            .collect()
    };
    let registry = list("REGISTRY_RELAYS");
    if registry.is_empty() {
        list("HOST_BADGE_RELAYS")
    } else {
        registry
    }
}

pub fn registry_relays() -> Vec<String> {
    registry_relays_from(|k| std::env::var(k).ok())
}

/// Publishes already-signed events to the registry relays. Fails only when a relay could not be
/// reached at all or the send itself failed, so callers keep the row's directory columns
/// unchanged on failure and the maintainer can press "republish".
pub async fn publish_events(
    keys: &Keys,
    relays: &[String],
    events: Vec<Event>,
) -> Result<(), String> {
    if relays.is_empty() {
        return Err(
            "REGISTRY_RELAYS or HOST_BADGE_RELAYS is not configured — nowhere to publish."
                .to_string(),
        );
    }
    let client = Client::new(keys.clone());
    for relay in relays {
        if let Err(e) = client.add_relay(relay).await {
            tracing::warn!(relay = %relay, error = %e, "[HOST_ORG_DIRECTORY] failed to add relay");
        }
    }
    client.connect().await;
    let mut result = Ok(());
    for event in events {
        if let Err(e) = client.send_event(event).await {
            tracing::error!(error = %e, "[HOST_ORG_DIRECTORY] failed to publish to relays");
            result = Err("Failed to publish to the registry relays.".to_string());
            break;
        }
    }
    client.disconnect().await.ok();
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_relays_prefer_registry_relays_then_fall_back_to_badge_relays() {
        let both = |k: &str| match k {
            "REGISTRY_RELAYS" => Some("wss://a.example, wss://b.example".to_string()),
            "HOST_BADGE_RELAYS" => Some("wss://badge.example".to_string()),
            _ => None,
        };
        assert_eq!(
            registry_relays_from(both),
            vec!["wss://a.example", "wss://b.example"]
        );
        let only_badge =
            |k: &str| (k == "HOST_BADGE_RELAYS").then(|| "wss://badge.example,".to_string());
        assert_eq!(
            registry_relays_from(only_badge),
            vec!["wss://badge.example"]
        );
        let blank_registry = |k: &str| match k {
            "REGISTRY_RELAYS" => Some("  ".to_string()),
            "HOST_BADGE_RELAYS" => Some("wss://badge.example".to_string()),
            _ => None,
        };
        assert_eq!(
            registry_relays_from(blank_registry),
            vec!["wss://badge.example"]
        );
        assert!(registry_relays_from(|_| None).is_empty());
    }
}
