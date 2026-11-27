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

use std::net::SocketAddr;
use std::time::Duration;

use ::url::Url;

use crate::components::services::host_registration::effective_api_base;

// The address rules every instance must share live in the kernel; re-exported for callers.
pub use moreinlaw_kernel::proof::{check_identity, is_public_ip};

const VERIFY_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_IDENTITY_BODY: usize = 4096;

/// Local development and tests only: lets the address check reach a private or http address.
pub fn allow_private_urls() -> bool {
    std::env::var("REGISTRY_ALLOW_PRIVATE_URLS").as_deref() == Ok("true")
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
