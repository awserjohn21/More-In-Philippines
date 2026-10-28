//! Signs Google Cloud Storage download links as the VM's own service account, so MoreInLaw - Offline
//! chunk links keep working without any stored storage key. When a phone's sync icon shows
//! failed or it says it cannot find the MoreInLaw - Online code, and the backend logs "chunk signing"
//! errors, the metadata server, the IAM signBlob call or the storage read failed here.
//!
//! Why not the S3-interop client: its HMAC key belongs to a person's account and the org policy
//! forbids service-account keys. A V4 signature (`GOOG4-RSA-SHA256`) needs no key file when the
//! signature itself comes from IAM Credentials `signBlob` -- the VM's token is enough.

use std::time::Duration;

use base64::Engine;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use tracing::error;

const HOST: &str = "storage.googleapis.com";
const METADATA_TOKEN_URL: &str =
    "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";
const HTTP_TIMEOUT: Duration = Duration::from_secs(10);

pub struct V4Request<'a> {
    pub bucket: &'a str,
    pub key: &'a str,
    pub signer_email: &'a str,
    pub now: DateTime<Utc>,
    pub ttl: Duration,
}

/// RFC 3986 unreserved characters pass through; everything else is %XX (uppercase hex), which is
/// what V4 requires and what makes a key with a space or `+` sign the same on both sides.
fn encode(s: &str, keep_slash: bool) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            b'/' if keep_slash => out.push('/'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn canonical_uri(r: &V4Request) -> String {
    format!("/{}/{}", r.bucket, encode(r.key, true))
}

fn scope(r: &V4Request) -> String {
    format!("{}/auto/storage/goog4_request", r.now.format("%Y%m%d"))
}

/// Parameters in alphabetical order, as the canonical request requires.
fn canonical_query(r: &V4Request) -> String {
    let credential = format!("{}/{}", r.signer_email, scope(r));
    format!(
        "X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential={}&X-Goog-Date={}&X-Goog-Expires={}&X-Goog-SignedHeaders=host",
        encode(&credential, false),
        r.now.format("%Y%m%dT%H%M%SZ"),
        r.ttl.as_secs(),
    )
}

fn canonical_request(r: &V4Request) -> String {
    format!(
        "GET\n{}\n{}\nhost:{HOST}\n\nhost\nUNSIGNED-PAYLOAD",
        canonical_uri(r),
        canonical_query(r)
    )
}

fn string_to_sign(r: &V4Request) -> String {
    format!(
        "GOOG4-RSA-SHA256\n{}\n{}\n{}",
        r.now.format("%Y%m%dT%H%M%SZ"),
        scope(r),
        hex::encode(Sha256::digest(canonical_request(r).as_bytes()))
    )
}

/// The host is fixed rather than configurable: the phone only accepts this exact host, so a
/// link built from an env var could only ever be wrong.
fn signed_url(r: &V4Request, signature: &[u8]) -> String {
    format!(
        "https://{HOST}{}?{}&X-Goog-Signature={}",
        canonical_uri(r),
        canonical_query(r),
        hex::encode(signature)
    )
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SignBlobResponse {
    signed_blob: String,
}

fn parse_token(raw: &[u8]) -> Result<String, String> {
    serde_json::from_slice::<TokenResponse>(raw)
        .map(|t| t.access_token)
        .map_err(|_| "the metadata server sent an unreadable token".to_string())
}

fn parse_signed_blob(raw: &[u8]) -> Result<Vec<u8>, String> {
    let parsed: SignBlobResponse =
        serde_json::from_slice(raw).map_err(|_| "IAM sent an unreadable signature".to_string())?;
    base64::engine::general_purpose::STANDARD
        .decode(parsed.signed_blob)
        .map_err(|_| "IAM sent a signature that is not base64".to_string())
}

fn http() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(HTTP_TIMEOUT)
        .build()
        .map_err(|e| {
            error!(error = %e, "chunk signing: could not build the HTTP client");
            "could not sign the download links".to_string()
        })
}

async fn metadata_token(http: &reqwest::Client) -> Result<String, String> {
    let response = http
        .get(METADATA_TOKEN_URL)
        .header("Metadata-Flavor", "Google")
        .send()
        .await
        .map_err(|e| {
            error!(error = %e, "chunk signing: metadata server unreachable");
            "could not sign the download links".to_string()
        })?;
    if !response.status().is_success() {
        error!(status = %response.status(), "chunk signing: metadata server refused the token request");
        return Err("could not sign the download links".into());
    }
    let body = response.bytes().await.map_err(|e| {
        error!(error = %e, "chunk signing: metadata token body unreadable");
        "could not sign the download links".to_string()
    })?;
    parse_token(&body)
}

async fn sign_blob(
    http: &reqwest::Client,
    token: &str,
    signer_email: &str,
    payload: &[u8],
) -> Result<Vec<u8>, String> {
    let url = format!(
        "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/{}:signBlob",
        encode(signer_email, false)
    );
    let body = serde_json::json!({
        "payload": base64::engine::general_purpose::STANDARD.encode(payload)
    });
    let response = http
        .post(url)
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .map_err(|e| {
            error!(error = %e, "chunk signing: signBlob request failed");
            "could not sign the download links".to_string()
        })?;
    let status = response.status();
    let raw = response.bytes().await.map_err(|e| {
        error!(error = %e, "chunk signing: signBlob body unreadable");
        "could not sign the download links".to_string()
    })?;
    if !status.is_success() {
        // Google's error body names the missing permission (for example
        // iam.serviceAccounts.signBlob) and holds no secret.
        error!(%status, body = %String::from_utf8_lossy(&raw), "chunk signing: signBlob refused");
        return Err("could not sign the download links".into());
    }
    parse_signed_blob(&raw)
}

/// A 15-minute (or `ttl`) GET link for `key`, signed as `signer_email` without any stored key.
pub async fn presign_get(
    bucket: &str,
    key: &str,
    signer_email: &str,
    ttl: Duration,
) -> Result<String, String> {
    let client = http()?;
    let token = metadata_token(&client).await?;
    let request = V4Request {
        bucket,
        key,
        signer_email,
        now: Utc::now(),
        ttl,
    };
    let signature = sign_blob(
        &client,
        &token,
        signer_email,
        string_to_sign(&request).as_bytes(),
    )
    .await?;
    Ok(signed_url(&request, &signature))
}

/// `Ok(None)` when the object doesn't exist. Reads through the JSON API with the VM's token, so
/// no HMAC key is involved.
pub async fn read_object(bucket: &str, key: &str) -> Result<Option<Vec<u8>>, String> {
    let client = http()?;
    let token = metadata_token(&client).await?;
    let url = format!(
        "https://{HOST}/storage/v1/b/{}/o/{}?alt=media",
        encode(bucket, false),
        encode(key, false)
    );
    let response = client
        .get(url)
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| {
            error!(error = %e, bucket, key, "chunk signing: storage read failed");
            "could not read the chunk pointer".to_string()
        })?;
    match response.status() {
        s if s.is_success() => response
            .bytes()
            .await
            .map(|b| Some(b.to_vec()))
            .map_err(|e| {
                error!(error = %e, "chunk signing: storage body unreadable");
                "could not read the chunk pointer".to_string()
            }),
        reqwest::StatusCode::NOT_FOUND => Ok(None),
        s => {
            error!(status = %s, bucket, key, "chunk signing: storage refused the read");
            Err("could not read the chunk pointer".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    const SA: &str = "751206866646-compute@developer.gserviceaccount.com";

    fn req<'a>(key: &'a str) -> V4Request<'a> {
        V4Request {
            bucket: "moreinlaw-chunk",
            key,
            signer_email: SA,
            now: Utc.with_ymd_and_hms(2026, 10, 8, 2, 3, 4).unwrap(),
            ttl: Duration::from_secs(15 * 60),
        }
    }

    #[test]
    fn canonical_request_is_the_v4_layout() {
        let r = req("chunk/abc/chunk.json");
        let expected = "GET\n\
/moreinlaw-chunk/chunk/abc/chunk.json\n\
X-Goog-Algorithm=GOOG4-RSA-SHA256&\
X-Goog-Credential=751206866646-compute%40developer.gserviceaccount.com%2F20261008%2Fauto%2Fstorage%2Fgoog4_request&\
X-Goog-Date=20261008T020304Z&X-Goog-Expires=900&X-Goog-SignedHeaders=host\n\
host:storage.googleapis.com\n\
\n\
host\n\
UNSIGNED-PAYLOAD";
        assert_eq!(canonical_request(&r), expected);
    }

    #[test]
    fn string_to_sign_hashes_the_canonical_request() {
        let r = req("chunk/abc/chunk.json");
        let expected = format!(
            "GOOG4-RSA-SHA256\n20261008T020304Z\n20261008/auto/storage/goog4_request\n{}",
            hex::encode(Sha256::digest(canonical_request(&r).as_bytes()))
        );
        assert_eq!(string_to_sign(&r), expected);
    }

    #[test]
    fn keys_are_encoded_but_slashes_kept() {
        assert_eq!(
            canonical_uri(&req("a b/c+d.json")),
            "/moreinlaw-chunk/a%20b/c%2Bd.json"
        );
        assert_eq!(encode("a-b_c.d~e", true), "a-b_c.d~e");
        assert_eq!(encode("a/b", false), "a%2Fb");
    }

    #[test]
    fn the_link_passes_the_phones_checks() {
        let url =
            reqwest::Url::parse(&signed_url(&req("chunk/abc/chunk.bin"), &[0xab, 0x01])).unwrap();
        assert_eq!(url.scheme(), "https");
        assert_eq!(url.host_str(), Some("storage.googleapis.com"));
        assert!(url.username().is_empty());
        assert!(url.port().is_none());
        assert!(url.path().starts_with("/moreinlaw-chunk/"));
        assert!(url.query().unwrap().contains("X-Goog-Expires=900"));
        assert!(url.query().unwrap().ends_with("X-Goog-Signature=ab01"));
    }

    #[test]
    fn parses_the_token_response() {
        let raw = br#"{"access_token":"tok","expires_in":3599,"token_type":"Bearer"}"#;
        assert_eq!(parse_token(raw).unwrap(), "tok");
        assert!(parse_token(b"nope").is_err());
    }

    #[test]
    fn parses_the_sign_blob_response() {
        let raw = br#"{"keyId":"k","signedBlob":"q wE="}"#;
        assert!(parse_signed_blob(raw).is_err());
        let raw = br#"{"keyId":"k","signedBlob":"qwE="}"#;
        assert_eq!(parse_signed_blob(raw).unwrap(), vec![0xab, 0x01]);
    }
}
