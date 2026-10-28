//! Reads the pointer to the newest MoreInLaw - Online code chunks that the CI chunk-sync job publishes to the
//! chunk bucket (`chunk/latest.json`, written by the `chunk-sync` job in `ci.yaml`). MoreInLaw - Offline phones sync
//! from it to draft fixes for reports, so when it can't be read a phone shows its sync icon as
//! failed and reports are drafted against stale or missing code.
//!
//! Unconfigured (`CHUNK_BUCKET` unset) and "nothing published yet" are the same answer, `None`:
//! that is the normal state in local development and CI, not an error.

use aws_sdk_s3::error::SdkError;
use aws_sdk_s3::operation::get_object::GetObjectError;
use serde::Deserialize;
use tracing::error;

use crate::components::services::{gcs_signer, storage};

pub const LATEST_KEY: &str = "chunk/latest.json";

#[derive(Debug, Clone, Deserialize)]
pub struct LatestChunk {
    pub ad_sha: String,
    pub format_version: u32,
    pub path: String,
    pub bytes: u64,
    pub sha256: String,
    pub bin_path: String,
    pub bin_bytes: u64,
    pub bin_sha256: String,
    pub synced_at: String,
}

fn non_blank(value: Option<String>) -> Option<String> {
    value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

pub fn chunk_bucket() -> Option<String> {
    non_blank(std::env::var("CHUNK_BUCKET").ok())
}

/// The service account whose identity signs chunk links and reads the pointer. Set on the deploy
/// VM so no storage key is needed; unset in local development and CI, which keep the S3-interop
/// client.
pub fn chunk_signing_sa() -> Option<String> {
    non_blank(std::env::var("CHUNK_SIGNING_SA").ok())
}

/// `Ok(None)` when no bucket is configured or `latest.json` doesn't exist yet.
pub async fn fetch_latest() -> Result<Option<LatestChunk>, String> {
    let Some(bucket) = chunk_bucket() else {
        return Ok(None);
    };
    if chunk_signing_sa().is_some() {
        return match gcs_signer::read_object(&bucket, LATEST_KEY).await? {
            Some(raw) => parse_latest(&raw).map(Some),
            None => Ok(None),
        };
    }
    let client = storage::build_client().await;
    let output = match client
        .get_object()
        .bucket(&bucket)
        .key(LATEST_KEY)
        .send()
        .await
    {
        Ok(o) => o,
        Err(SdkError::ServiceError(e)) if matches!(e.err(), GetObjectError::NoSuchKey(_)) => {
            return Ok(None);
        }
        Err(e) => {
            error!(error = ?e, bucket, "failed to read chunk/latest.json");
            return Err("could not read the chunk pointer".into());
        }
    };
    let bytes = output.body.collect().await.map_err(|e| {
        error!(error = ?e, "failed to read chunk/latest.json body");
        "could not read the chunk pointer".to_string()
    })?;
    parse_latest(&bytes.into_bytes()).map(Some)
}

fn parse_latest(raw: &[u8]) -> Result<LatestChunk, String> {
    serde_json::from_slice(raw).map_err(|e| {
        error!(error = %e, "chunk/latest.json is not in the expected shape");
        "the chunk pointer is malformed".to_string()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"{"ad_sha":"abc","format_version":3,"path":"chunk/abc/chunk.json",
        "bin_path":"chunk/abc/chunk.bin","bin_bytes":2048,"bin_sha256":"bb","bytes":1024,
        "sha256":"jj","chunks":4918,"synced_at":"2026-10-12T00:00:00Z"}"#;

    #[test]
    fn parses_what_the_monday_job_writes() {
        let latest = parse_latest(SAMPLE.as_bytes()).unwrap();
        assert_eq!(latest.ad_sha, "abc");
        assert_eq!(latest.format_version, 3);
        assert_eq!(latest.bin_path, "chunk/abc/chunk.bin");
        assert_eq!(latest.bin_bytes, 2048);
    }

    #[test]
    fn a_pointer_missing_the_vectors_file_is_rejected() {
        let old = r#"{"ad_sha":"abc","format_version":3,"path":"p","bytes":1,"sha256":"s","synced_at":"t"}"#;
        assert!(parse_latest(old.as_bytes()).is_err());
    }

    #[test]
    fn a_blank_signer_counts_as_unset() {
        assert_eq!(non_blank(None), None);
        assert_eq!(non_blank(Some("  ".into())), None);
        assert_eq!(
            non_blank(Some(" sa@x.iam ".into())),
            Some("sa@x.iam".into())
        );
    }

    #[test]
    fn garbage_is_rejected() {
        assert!(parse_latest(b"not json").is_err());
    }
}
