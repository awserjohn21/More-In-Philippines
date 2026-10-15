//! The maintainer-signed kind-30778 "org directory" entry: the public statement "this npub is a
//! legitimate MoreInLaw Host, and here is where to reach it". The phone app lists organizations
//! from these and ignores any entry the maintainer key did not sign, so an organization that
//! was approved but never appears in the app is usually an entry that failed to publish here.
//!
//! This completes the two-tier signing model in `webrtc/docs/badges/lawyer-badge-architecture.md`:
//! per-lawyer badges (kind 30777) are signed by each Host, and this entry is signed by the
//! maintainer, only for a registry row the maintainer approved. A verifier chains from the
//! directory entry (maintainer pubkey, `d` = the organization's slug) through its `p` tag to the
//! Host's operator key and on to that Host's lawyer badges.
//!
//! Only the maintainer instance signs these. Other Hosts do not hold the maintainer key; they
//! apply with a kind-30779 registration (`host_registration.rs`).

use nostr_sdk::prelude::*;

use super::host_registration::{effective_api_base, SCHEMA_VERSION};
use crate::components::structs::host_organizations::HostOrganization;

/// Proprietary, addressable (30000-39999) — see the module doc.
pub const ORG_DIRECTORY_KIND: u16 = 30778;

/// What a directory entry says about the organization. The phone app lists only `Listed`
/// entries: a status tag is how suspension and removal reach relays that ignore deletion.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum EntryStatus {
    Listed,
    Suspended,
    Removed,
}

impl EntryStatus {
    fn tag_value(self) -> Option<&'static str> {
        match self {
            EntryStatus::Listed => None,
            EntryStatus::Suspended => Some("suspended"),
            EntryStatus::Removed => Some("removed"),
        }
    }
}

/// The entry for one organization, stamped now.
pub fn build_directory_event(
    maintainer: &Keys,
    org: &HostOrganization,
    status: EntryStatus,
) -> Result<Event, String> {
    build_directory_event_at(maintainer, org, status, Timestamp::now())
}

fn build_directory_event_at(
    maintainer: &Keys,
    org: &HostOrganization,
    status: EntryStatus,
    created_at: Timestamp,
) -> Result<Event, String> {
    let operator = PublicKey::from_bech32(&org.operator_npub)
        .map_err(|e| format!("operator key of {} is not a valid npub: {e}", org.slug))?;
    let tag = |parts: &[&str]| Tag::parse(parts).map_err(|e| format!("could not build tag: {e}"));

    let mut tags = vec![
        Tag::identifier(org.slug.clone()),
        Tag::public_key(operator),
        tag(&["name", &org.name])?,
        tag(&["url", &org.portal_url])?,
        tag(&[
            "api",
            &effective_api_base(&org.portal_url, org.api_url.as_deref()),
        ])?,
    ];
    if let Some(g) = &org.geohash {
        tags.push(tag(&["g", g])?);
    }
    tags.push(tag(&["v", SCHEMA_VERSION])?);
    if let Some(value) = status.tag_value() {
        tags.push(tag(&["status", value])?);
    }

    let content = serde_json::json!({ "name": org.name, "url": org.portal_url }).to_string();
    EventBuilder::new(Kind::Custom(ORG_DIRECTORY_KIND), content, tags)
        .custom_created_at(created_at)
        .to_event(maintainer)
        .map_err(|e| format!("could not sign the directory entry: {e}"))
}

/// Asks relays to drop the organization's directory entry (NIP-09, addressed by its slot).
fn build_removal_event_at(
    maintainer: &Keys,
    org: &HostOrganization,
    created_at: Timestamp,
) -> Result<Event, String> {
    let coordinate = format!(
        "{ORG_DIRECTORY_KIND}:{}:{}",
        maintainer.public_key().to_hex(),
        org.slug
    );
    let tags =
        vec![Tag::parse(&["a", &coordinate]).map_err(|e| format!("could not build tag: {e}"))?];
    EventBuilder::new(
        Kind::EventDeletion,
        "organization is no longer listed",
        tags,
    )
    .custom_created_at(created_at)
    .to_event(maintainer)
    .map_err(|e| format!("could not sign the removal: {e}"))
}

/// The two events that take an organization off the list: a deletion of its entry, then a
/// status-tagged entry one second later. Not every relay honours deletion, but every relay
/// replaces an addressable event with a newer one, so the second is what reliably hides it.
pub fn build_withdrawal(
    maintainer: &Keys,
    org: &HostOrganization,
    status: EntryStatus,
) -> Result<(Event, Event), String> {
    if status == EntryStatus::Listed {
        return Err("a withdrawal needs a suspended or removed status".to_string());
    }
    let now = Timestamp::now();
    let deletion = build_removal_event_at(maintainer, org, now)?;
    let entry = build_directory_event_at(maintainer, org, status, now + 1)?;
    Ok((deletion, entry))
}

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
    use chrono::Utc;

    fn tag_values(event: &Event, key: &str) -> Vec<String> {
        event
            .tags()
            .iter()
            .filter_map(|t| {
                let parts = t.as_vec();
                (parts.first().map(String::as_str) == Some(key))
                    .then(|| parts.get(1).cloned())
                    .flatten()
            })
            .collect()
    }

    fn org(operator: &Keys) -> HostOrganization {
        let now = Utc::now();
        HostOrganization {
            id: 1,
            slug: "main-org".into(),
            name: "main-org".into(),
            portal_url: "https://main-org.example".into(),
            api_url: None,
            operator_npub: operator.public_key().to_bech32().unwrap(),
            relays: vec!["wss://nos.lol".into()],
            geohash: Some("wdw4f".into()),
            status: "active".into(),
            url_verified_at: Some(now),
            registration_created_at: now,
            directory_event_id: None,
            directory_published_at: None,
            created_at: now,
            updated_at: now,
        }
    }

    #[test]
    fn directory_event_includes_api_and_version_tags() {
        let (maintainer, operator) = (Keys::generate(), Keys::generate());
        let ev = build_directory_event(&maintainer, &org(&operator), EntryStatus::Listed).unwrap();

        assert_eq!(ev.kind, Kind::Custom(ORG_DIRECTORY_KIND));
        assert_eq!(ev.pubkey, maintainer.public_key());
        assert!(ev.verify().is_ok());
        assert_eq!(tag_values(&ev, "d"), vec!["main-org"]);
        assert_eq!(tag_values(&ev, "p"), vec![operator.public_key().to_hex()]);
        assert_eq!(tag_values(&ev, "name"), vec!["main-org"]);
        assert_eq!(
            tag_values(&ev, "url"),
            vec!["https://main-org.example"]
        );
        assert_eq!(
            tag_values(&ev, "api"),
            vec!["https://main-org.example/backend"]
        );
        assert_eq!(tag_values(&ev, "g"), vec!["wdw4f"]);
        assert_eq!(tag_values(&ev, "v"), vec![SCHEMA_VERSION]);
        assert!(tag_values(&ev, "status").is_empty());
    }

    #[test]
    fn directory_event_uses_an_explicit_api_address() {
        let (maintainer, operator) = (Keys::generate(), Keys::generate());
        let mut o = org(&operator);
        o.api_url = Some("https://api.main-org.example".into());
        let ev = build_directory_event(&maintainer, &o, EntryStatus::Listed).unwrap();
        assert_eq!(
            tag_values(&ev, "api"),
            vec!["https://api.main-org.example"]
        );
    }

    #[test]
    fn directory_event_omits_geohash_when_unset() {
        let (maintainer, operator) = (Keys::generate(), Keys::generate());
        let mut o = org(&operator);
        o.geohash = None;
        let ev = build_directory_event(&maintainer, &o, EntryStatus::Listed).unwrap();
        assert!(tag_values(&ev, "g").is_empty());
    }

    #[test]
    fn directory_event_keeps_name_and_url_content_for_older_readers() {
        let (maintainer, operator) = (Keys::generate(), Keys::generate());
        let ev = build_directory_event(&maintainer, &org(&operator), EntryStatus::Listed).unwrap();
        let content: serde_json::Value = serde_json::from_str(&ev.content).unwrap();
        assert_eq!(content["name"], "main-org");
        assert_eq!(content["url"], "https://main-org.example");
    }

    #[test]
    fn directory_event_marks_a_suspended_organization() {
        let (maintainer, operator) = (Keys::generate(), Keys::generate());
        let ev =
            build_directory_event(&maintainer, &org(&operator), EntryStatus::Suspended).unwrap();
        assert_eq!(tag_values(&ev, "status"), vec!["suspended"]);
        assert_eq!(tag_values(&ev, "d"), vec!["main-org"]);
    }

    #[test]
    fn directory_event_marks_a_removed_organization() {
        let (maintainer, operator) = (Keys::generate(), Keys::generate());
        let ev = build_directory_event(&maintainer, &org(&operator), EntryStatus::Removed).unwrap();
        assert_eq!(tag_values(&ev, "status"), vec!["removed"]);
    }

    #[test]
    fn withdrawal_entry_is_newer_than_the_deletion_it_follows() {
        // A deletion covers events up to its own time, so an entry stamped the same second
        // would be deleted along with the listing it is meant to replace.
        let (maintainer, operator) = (Keys::generate(), Keys::generate());
        let (deletion, entry) =
            build_withdrawal(&maintainer, &org(&operator), EntryStatus::Suspended).unwrap();
        assert_eq!(deletion.kind, Kind::EventDeletion);
        assert_eq!(entry.kind, Kind::Custom(ORG_DIRECTORY_KIND));
        assert!(entry.created_at > deletion.created_at);
        assert_eq!(tag_values(&entry, "status"), vec!["suspended"]);
    }

    #[test]
    fn withdrawal_for_a_listed_organization_is_refused() {
        let (maintainer, operator) = (Keys::generate(), Keys::generate());
        assert!(build_withdrawal(&maintainer, &org(&operator), EntryStatus::Listed).is_err());
    }

    #[test]
    fn removal_event_targets_the_directory_slot_of_the_maintainer() {
        let (maintainer, operator) = (Keys::generate(), Keys::generate());
        let ev = build_removal_event_at(&maintainer, &org(&operator), Timestamp::now()).unwrap();
        assert_eq!(ev.kind, Kind::EventDeletion);
        assert_eq!(ev.pubkey, maintainer.public_key());
        assert_eq!(
            tag_values(&ev, "a"),
            vec![format!(
                "{ORG_DIRECTORY_KIND}:{}:main-org",
                maintainer.public_key().to_hex()
            )]
        );
    }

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
