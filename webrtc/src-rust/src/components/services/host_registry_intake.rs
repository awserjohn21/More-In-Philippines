//! How the maintainer instance turns organizations' applications into registry rows and checks
//! that each one really controls the address it claims. A Host that applied and never shows up
//! as verified should look here: its site did not answer `/api/host_identity` with the same
//! slug and operator key, answered with a redirect, was slow, or sits on a private address.
//!
//! This runs on the maintainer instance only, on a timer and when a Super Admin presses
//! "re-verify". Anyone can publish a registration to a relay, so nothing in one is trusted until
//! the address check passes and a person approves it. The address check calls a URL a stranger
//! chose, so it refuses private and loopback addresses, pins the connection to the address it
//! just checked (no DNS rebinding), follows no redirects, and reads a small body at most.

use crate::components::services::host_registration::{effective_api_base, HostRegistration};
use crate::components::services::site_identity::verify_site_identity;
use crate::components::structs::host_organizations::{
    HostOrganization, STATUS_ACTIVE, STATUS_REMOVED,
};

#[derive(Debug, PartialEq)]
pub enum IgnoreReason {
    /// An event no newer than the one already stored: relays replay old events.
    Stale,
    /// The maintainer removed this Host; only the maintainer can bring it back.
    Removed,
}

#[derive(Debug, PartialEq)]
pub enum RejectReason {
    SlugTaken,
    UrlTaken,
    /// The slug is the 30778 slot, so it is fixed for an organization's life.
    SlugChanged,
}

#[derive(Debug, PartialEq)]
pub enum IngestDecision {
    Insert,
    Update {
        org_id: i32,
        /// The address changed, so an earlier URL proof no longer counts.
        url_changed: bool,
        /// An active listing whose address changed goes back to pending until re-proved.
        reset_to_pending: bool,
        /// An active listing whose public details changed needs a new directory entry.
        republish: bool,
    },
    Ignore(IgnoreReason),
    Reject(RejectReason),
}

/// `rows` are every registry row sharing the registration's operator key, slug or address.
pub fn decide(reg: &HostRegistration, rows: &[HostOrganization]) -> IngestDecision {
    let held_by_other = |taken: &dyn Fn(&HostOrganization) -> bool| {
        rows.iter()
            .any(|r| r.operator_npub != reg.operator_npub && taken(r))
    };

    let Some(row) = rows.iter().find(|r| r.operator_npub == reg.operator_npub) else {
        if held_by_other(&|r| r.slug == reg.slug) {
            return IngestDecision::Reject(RejectReason::SlugTaken);
        }
        if held_by_other(&|r| r.portal_url == reg.portal_url) {
            return IngestDecision::Reject(RejectReason::UrlTaken);
        }
        return IngestDecision::Insert;
    };

    if reg.created_at <= row.registration_created_at.timestamp() {
        return IngestDecision::Ignore(IgnoreReason::Stale);
    }
    if row.status == STATUS_REMOVED {
        return IngestDecision::Ignore(IgnoreReason::Removed);
    }
    if row.slug != reg.slug {
        return IngestDecision::Reject(RejectReason::SlugChanged);
    }
    if held_by_other(&|r| r.portal_url == reg.portal_url) {
        return IngestDecision::Reject(RejectReason::UrlTaken);
    }

    let url_changed = row.portal_url != reg.portal_url
        || effective_api_base(&row.portal_url, row.api_url.as_deref())
            != effective_api_base(&reg.portal_url, reg.api_url.as_deref());
    let active = row.status == STATUS_ACTIVE;
    let details_changed =
        row.name != reg.name || row.geohash != reg.geohash || row.relays != reg.relays;

    IngestDecision::Update {
        org_id: row.id,
        url_changed,
        reset_to_pending: active && url_changed,
        republish: active && !url_changed && details_changed,
    }
}

/// Asks the organization's own site who it is. `allow_private` is for local development and
/// tests only; the maintainer instance runs with it off.
pub async fn verify_host_identity(
    org: &HostOrganization,
    allow_private: bool,
) -> Result<(), String> {
    verify_site_identity(
        &org.slug,
        &org.operator_npub,
        &org.portal_url,
        org.api_url.as_deref(),
        allow_private,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{TimeZone, Utc};

    const NPUB: &str = "npub1m7lzt4jmcutc0c9v0dgk8uzu6ae4xqn6s4sk8thl6nzxw5dyyqksdgansu";
    const OTHER_NPUB: &str = "npub1juzsrwp5q8hrcawhu2rw4q4m8dsj7fnd2fuxcpmaf5v2z3agdq0q58djak";

    fn at(secs: i64) -> chrono::DateTime<Utc> {
        Utc.timestamp_opt(secs, 0).unwrap()
    }

    fn row(status: &str) -> HostOrganization {
        HostOrganization {
            id: 7,
            slug: "main-org".into(),
            name: "main-org".into(),
            portal_url: "https://main-org.example".into(),
            api_url: None,
            operator_npub: NPUB.into(),
            relays: vec!["wss://nos.lol".into()],
            geohash: Some("wdw4f".into()),
            status: status.into(),
            url_verified_at: Some(at(1_000)),
            registration_created_at: at(1_000),
            directory_event_id: None,
            directory_published_at: None,
            created_at: at(1_000),
            updated_at: at(1_000),
        }
    }

    fn reg() -> HostRegistration {
        HostRegistration {
            slug: "main-org".into(),
            name: "main-org".into(),
            portal_url: "https://main-org.example".into(),
            api_url: None,
            operator_npub: NPUB.into(),
            relays: vec!["wss://nos.lol".into()],
            geohash: Some("wdw4f".into()),
            picture: None,
            event_id: "e2".into(),
            created_at: 2_000,
        }
    }

    fn update(url_changed: bool, reset: bool, republish: bool) -> IngestDecision {
        IngestDecision::Update {
            org_id: 7,
            url_changed,
            reset_to_pending: reset,
            republish,
        }
    }

    #[test]
    fn ingest_inserts_new_as_pending() {
        assert_eq!(decide(&reg(), &[]), IngestDecision::Insert);
    }

    #[test]
    fn ingest_rejects_slug_taken_by_other_operator() {
        let mut other = row("active");
        other.operator_npub = OTHER_NPUB.into();
        other.portal_url = "https://other.example".into();
        assert_eq!(
            decide(&reg(), &[other]),
            IngestDecision::Reject(RejectReason::SlugTaken)
        );
    }

    #[test]
    fn ingest_rejects_url_taken_by_other_operator() {
        let mut other = row("active");
        other.operator_npub = OTHER_NPUB.into();
        other.slug = "someone-else".into();
        assert_eq!(
            decide(&reg(), &[other]),
            IngestDecision::Reject(RejectReason::UrlTaken)
        );
    }

    #[test]
    fn ingest_newest_created_at_wins() {
        let mut older = reg();
        older.created_at = 1_000;
        assert_eq!(
            decide(&older, &[row("active")]),
            IngestDecision::Ignore(IgnoreReason::Stale)
        );
        older.created_at = 500;
        assert_eq!(
            decide(&older, &[row("active")]),
            IngestDecision::Ignore(IgnoreReason::Stale)
        );
    }

    #[test]
    fn ingest_newer_event_with_no_change_only_records_the_event() {
        assert_eq!(
            decide(&reg(), &[row("active")]),
            update(false, false, false)
        );
    }

    #[test]
    fn ingest_url_change_on_active_resets_to_pending() {
        let mut r = reg();
        r.portal_url = "https://new.main-org.example".into();
        assert_eq!(decide(&r, &[row("active")]), update(true, true, false));
    }

    #[test]
    fn ingest_api_change_on_active_resets_to_pending() {
        let mut r = reg();
        r.api_url = Some("https://api.main-org.example".into());
        assert_eq!(decide(&r, &[row("active")]), update(true, true, false));
    }

    #[test]
    fn ingest_explicit_api_equal_to_default_is_not_a_change() {
        let mut r = reg();
        r.api_url = Some("https://main-org.example/backend".into());
        assert_eq!(decide(&r, &[row("active")]), update(false, false, false));
    }

    #[test]
    fn ingest_name_change_on_active_stays_active_and_republishes() {
        let mut r = reg();
        r.name = "main-dev Law Offices".into();
        assert_eq!(decide(&r, &[row("active")]), update(false, false, true));
    }

    #[test]
    fn ingest_geohash_or_relay_change_on_active_republishes() {
        let mut r = reg();
        r.geohash = Some("wdw4g".into());
        assert_eq!(decide(&r, &[row("active")]), update(false, false, true));
        let mut r = reg();
        r.relays = vec!["wss://relay.damus.io".into()];
        assert_eq!(decide(&r, &[row("active")]), update(false, false, true));
    }

    #[test]
    fn ingest_changes_on_pending_never_republish_or_reset() {
        let mut r = reg();
        r.name = "Changed".into();
        r.portal_url = "https://new.main-org.example".into();
        assert_eq!(decide(&r, &[row("pending")]), update(true, false, false));
    }

    #[test]
    fn ingest_changes_on_suspended_stay_suspended() {
        let mut r = reg();
        r.name = "Changed".into();
        assert_eq!(decide(&r, &[row("suspended")]), update(false, false, false));
    }

    #[test]
    fn ingest_ignores_a_removed_organization() {
        assert_eq!(
            decide(&reg(), &[row("removed")]),
            IngestDecision::Ignore(IgnoreReason::Removed)
        );
    }

    #[test]
    fn ingest_rejects_a_slug_change_for_the_same_operator() {
        let mut r = reg();
        r.slug = "main-org-2".into();
        assert_eq!(
            decide(&r, &[row("active")]),
            IngestDecision::Reject(RejectReason::SlugChanged)
        );
    }

    #[test]
    fn ingest_rejects_moving_onto_another_operators_url() {
        let mut other = row("active");
        other.id = 9;
        other.operator_npub = OTHER_NPUB.into();
        other.slug = "someone-else".into();
        other.portal_url = "https://taken.example".into();
        let mut r = reg();
        r.portal_url = "https://taken.example".into();
        assert_eq!(
            decide(&r, &[row("active"), other]),
            IngestDecision::Reject(RejectReason::UrlTaken)
        );
    }
}
