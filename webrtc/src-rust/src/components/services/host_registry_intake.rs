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

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::time::Duration;

use ::url::Url;

use crate::components::services::host_registration::{effective_api_base, HostRegistration};
use crate::components::structs::host_organizations::{
    HostIdentityResponse, HostOrganization, STATUS_ACTIVE, STATUS_REMOVED,
};

const VERIFY_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_IDENTITY_BODY: usize = 4096;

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

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    let carrier_grade_nat = o[0] == 100 && (o[1] & 0xc0) == 64;
    let benchmarking = o[0] == 198 && (o[1] & 0xfe) == 18;
    let protocol_assignments = o[0] == 192 && o[1] == 0 && o[2] == 0;
    !(ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_unspecified()
        || ip.is_multicast()
        || ip.is_documentation()
        || o[0] == 0
        || o[0] >= 240
        || carrier_grade_nat
        || benchmarking
        || protocol_assignments)
}

fn is_public_v6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_public_v4(v4);
    }
    let seg = ip.segments();
    // 64:ff9b::/96 carries an IPv4 address in its last 32 bits.
    if seg[0] == 0x64 && seg[1] == 0xff9b {
        let v4 = Ipv4Addr::new(
            (seg[6] >> 8) as u8,
            seg[6] as u8,
            (seg[7] >> 8) as u8,
            seg[7] as u8,
        );
        return is_public_v4(v4);
    }
    let unique_local = (seg[0] & 0xfe00) == 0xfc00;
    let link_local = (seg[0] & 0xffc0) == 0xfe80;
    let documentation = seg[0] == 0x2001 && seg[1] == 0x0db8;
    !(ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || unique_local
        || link_local
        || documentation)
}

/// Whether a connection to this address could only reach the public internet.
pub fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_v4(v4),
        IpAddr::V6(v6) => is_public_v6(v6),
    }
}

/// Compares what a site answered at `/api/host_identity` with what the registration claimed.
pub fn check_identity(slug: &str, operator_npub: &str, body: &[u8]) -> Result<(), String> {
    let answered: HostIdentityResponse = serde_json::from_slice(body)
        .map_err(|_| "the site's identity answer is not the expected JSON".to_string())?;
    if answered.slug != slug {
        return Err("the site answered with a different slug".to_string());
    }
    if answered.operator_npub != operator_npub {
        return Err("the site answered with a different operator key".to_string());
    }
    Ok(())
}

fn check_scheme(url: &Url, allow_private: bool) -> Result<(), String> {
    if url.scheme() == "https" || allow_private {
        Ok(())
    } else {
        Err("the site's address must be https".to_string())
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

/// The address proof on bare values, so the federation can run it without a registry row.
pub async fn verify_site_identity(
    slug: &str,
    operator_npub: &str,
    portal_url: &str,
    api_url: Option<&str>,
    allow_private: bool,
) -> Result<(), String> {
    let base = effective_api_base(portal_url, api_url);
    let body = guarded_get(
        &format!("{base}/api/host_identity"),
        allow_private,
        VERIFY_TIMEOUT,
        MAX_IDENTITY_BODY,
        None,
    )
    .await?;
    check_identity(slug, operator_npub, &body)
}

/// GET a URL a stranger chose: public addresses only (unless `allow_private`), connection pinned
/// to the address just checked, no redirects, body capped at `max_body`.
pub(crate) async fn guarded_get(
    raw_url: &str,
    allow_private: bool,
    timeout: Duration,
    max_body: usize,
    authorization: Option<&str>,
) -> Result<Vec<u8>, String> {
    let url =
        Url::parse(raw_url).map_err(|_| "the site's address is not a valid URL".to_string())?;
    let host = url
        .host_str()
        .ok_or_else(|| "the site's address has no host".to_string())?
        .to_string();
    let port = url
        .port_or_known_default()
        .ok_or_else(|| "the site's address has no port".to_string())?;

    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), port))
        .await
        .map_err(|_| "the site's address could not be resolved".to_string())?
        .collect();
    let Some(first) = addrs.first().copied() else {
        return Err("the site's address could not be resolved".to_string());
    };
    if !allow_private && addrs.iter().any(|a| !is_public_ip(a.ip())) {
        return Err("the site's address points to a private network address".to_string());
    }
    check_scheme(&url, allow_private)?;

    // Pinned to the address just checked, so a DNS answer that changes between the check and
    // the request cannot steer the call at an internal host.
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(timeout)
        .resolve(&host, first)
        .build()
        .map_err(|_| "could not prepare the check".to_string())?;
    let mut request = client.get(url);
    if let Some(auth) = authorization {
        request = request.header(reqwest::header::AUTHORIZATION, auth);
    }
    let mut response = request
        .send()
        .await
        .map_err(|_| "the site did not answer".to_string())?;
    if response.status() != reqwest::StatusCode::OK {
        return Err(format!(
            "the site answered with status {}",
            response.status()
        ));
    }

    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "the site's answer was cut off".to_string())?
    {
        body.extend_from_slice(&chunk);
        if body.len() > max_body {
            return Err("the site's answer is too large".to_string());
        }
    }
    Ok(body)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{TimeZone, Utc};
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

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

    #[test]
    fn is_public_ip_refuses_every_private_range() {
        let refused = [
            "127.0.0.1",
            "10.0.0.5",
            "172.16.0.1",
            "172.31.255.255",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "198.18.0.1",
            "224.0.0.1",
            "255.255.255.255",
            "::1",
            "::",
            "fe80::1",
            "fc00::1",
            "fd12:3456::1",
            "ff02::1",
            "::ffff:127.0.0.1",
            "::ffff:10.0.0.1",
        ];
        for ip in refused {
            assert!(!is_public_ip(ip.parse().unwrap()), "{ip} must be refused");
        }
        for ip in [
            "8.8.8.8",
            "203.0.113.10",
            "172.32.0.1",
            "2606:4700:4700::1111",
        ] {
            assert!(is_public_ip(ip.parse().unwrap()), "{ip} must be allowed");
        }
    }

    #[test]
    fn check_identity_accepts_matching_slug_and_key() {
        let body = format!(r#"{{"slug":"main-org","operator_npub":"{NPUB}"}}"#);
        assert!(check_identity("main-org", NPUB, body.as_bytes()).is_ok());
    }

    #[test]
    fn check_identity_rejects_wrong_key_wrong_slug_and_garbage() {
        let wrong_key = format!(r#"{{"slug":"main-org","operator_npub":"{OTHER_NPUB}"}}"#);
        assert!(check_identity("main-org", NPUB, wrong_key.as_bytes()).is_err());
        let wrong_slug = format!(r#"{{"slug":"other","operator_npub":"{NPUB}"}}"#);
        assert!(check_identity("main-org", NPUB, wrong_slug.as_bytes()).is_err());
        assert!(check_identity("main-org", NPUB, b"<html>not json</html>").is_err());
    }

    async fn org_at(server: &MockServer) -> HostOrganization {
        let mut o = row("pending");
        o.portal_url = server.uri();
        o.url_verified_at = None;
        o
    }

    fn identity_json() -> String {
        format!(r#"{{"slug":"main-org","operator_npub":"{NPUB}"}}"#)
    }

    #[tokio::test]
    async fn verify_url_succeeds_when_site_answers_with_the_same_identity() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/backend/api/host_identity"))
            .respond_with(ResponseTemplate::new(200).set_body_string(identity_json()))
            .mount(&server)
            .await;
        assert_eq!(
            verify_host_identity(&org_at(&server).await, true).await,
            Ok(())
        );
    }

    #[tokio::test]
    async fn verify_url_fails_on_npub_mismatch() {
        let server = MockServer::start().await;
        let body = format!(r#"{{"slug":"main-org","operator_npub":"{OTHER_NPUB}"}}"#);
        Mock::given(method("GET"))
            .and(path("/backend/api/host_identity"))
            .respond_with(ResponseTemplate::new(200).set_body_string(body))
            .mount(&server)
            .await;
        assert!(verify_host_identity(&org_at(&server).await, true)
            .await
            .is_err());
    }

    #[tokio::test]
    async fn verify_url_does_not_follow_redirects() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/backend/api/host_identity"))
            .respond_with(ResponseTemplate::new(302).insert_header("Location", "/elsewhere"))
            .mount(&server)
            .await;
        Mock::given(method("GET"))
            .and(path("/elsewhere"))
            .respond_with(ResponseTemplate::new(200).set_body_string(identity_json()))
            .mount(&server)
            .await;
        assert!(verify_host_identity(&org_at(&server).await, true)
            .await
            .is_err());
    }

    #[tokio::test]
    async fn verify_url_fails_on_server_error() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .respond_with(ResponseTemplate::new(500))
            .mount(&server)
            .await;
        assert!(verify_host_identity(&org_at(&server).await, true)
            .await
            .is_err());
    }

    #[tokio::test]
    async fn verify_url_refuses_an_oversized_answer() {
        let server = MockServer::start().await;
        let padding = " ".repeat(MAX_IDENTITY_BODY + 100);
        Mock::given(method("GET"))
            .respond_with(
                ResponseTemplate::new(200).set_body_string(format!("{}{padding}", identity_json())),
            )
            .mount(&server)
            .await;
        assert!(verify_host_identity(&org_at(&server).await, true)
            .await
            .is_err());
    }

    #[tokio::test]
    async fn verify_url_refuses_private_addresses_unless_allowed() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .respond_with(ResponseTemplate::new(200).set_body_string(identity_json()))
            .mount(&server)
            .await;
        let err = verify_host_identity(&org_at(&server).await, false)
            .await
            .unwrap_err();
        assert!(err.contains("private"), "got: {err}");
    }

    #[tokio::test]
    async fn verify_url_fails_when_nothing_is_listening() {
        let mut o = row("pending");
        o.portal_url = "http://127.0.0.1:1".into();
        assert!(verify_host_identity(&o, true).await.is_err());
    }

    #[test]
    fn check_scheme_requires_https_unless_private_allowed() {
        let https = Url::parse("https://a.example/x").unwrap();
        let http = Url::parse("http://a.example/x").unwrap();
        assert!(check_scheme(&https, false).is_ok());
        assert!(check_scheme(&http, false).is_err());
        assert!(check_scheme(&http, true).is_ok());
    }
}
