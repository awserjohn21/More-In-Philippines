//! Checks that an organization's website really belongs to it, before this server trusts or
//! lists it. A site fails when it does not answer with the same short name and operator key,
//! redirects, answers slowly, sends too much, or sits on a private address.
//!
//! This runs when the user opens an organization in the federation list, when another
//! organization is proved, and on the maintainer's registry timer. Users would report an
//! organization stuck as "unproved" or "address check failed".
//!
//! The address is chosen by a stranger, so a request refuses private and loopback addresses,
//! is pinned to the address just checked (no DNS rebinding), follows no redirects, and reads a
//! small body at most.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::time::Duration;

use ::url::Url;

use crate::components::services::host_registration::effective_api_base;
use crate::components::structs::host_identity::HostIdentityResponse;

const VERIFY_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_IDENTITY_BODY: usize = 4096;

/// Local development and tests only: lets the address check reach a private or http address.
pub fn allow_private_urls() -> bool {
    std::env::var("REGISTRY_ALLOW_PRIVATE_URLS").as_deref() == Ok("true")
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
pub async fn guarded_get(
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
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    const NPUB: &str = "npub1m7lzt4jmcutc0c9v0dgk8uzu6ae4xqn6s4sk8thl6nzxw5dyyqksdgansu";
    const OTHER_NPUB: &str = "npub1juzsrwp5q8hrcawhu2rw4q4m8dsj7fnd2fuxcpmaf5v2z3agdq0q58djak";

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

    async fn verify_at(portal_url: &str, allow_private: bool) -> Result<(), String> {
        verify_site_identity("main-org", NPUB, portal_url, None, allow_private).await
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
        assert_eq!(verify_at(&server.uri(), true).await, Ok(()));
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
        assert!(verify_at(&server.uri(), true).await.is_err());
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
        assert!(verify_at(&server.uri(), true).await.is_err());
    }

    #[tokio::test]
    async fn verify_url_fails_on_server_error() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .respond_with(ResponseTemplate::new(500))
            .mount(&server)
            .await;
        assert!(verify_at(&server.uri(), true).await.is_err());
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
        assert!(verify_at(&server.uri(), true).await.is_err());
    }

    #[tokio::test]
    async fn verify_url_refuses_private_addresses_unless_allowed() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .respond_with(ResponseTemplate::new(200).set_body_string(identity_json()))
            .mount(&server)
            .await;
        let err = verify_at(&server.uri(), false).await.unwrap_err();
        assert!(err.contains("private"), "got: {err}");
    }

    #[tokio::test]
    async fn verify_url_fails_when_nothing_is_listening() {
        assert!(verify_at("http://127.0.0.1:1", true).await.is_err());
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
