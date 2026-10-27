//! `GET /api/vd/chunk`: hands a signed-in MoreInLaw - Offline phone short-lived download links for the
//! newest MoreInLaw - Online code chunks, so it can draft fixes for reports. A phone whose sync icon
//! shows failed, or that says it cannot find the MoreInLaw - Online code, is failing here or in
//! `services/chunk_store.rs`. The phone holds no storage credentials: it gets presigned links
//! that expire after 15 minutes, and 204 while nothing has been published yet.

use std::time::Duration;

use actix_web::{HttpResponse, Responder};
use aws_sdk_s3::presigning::PresigningConfig;
use serde::Serialize;
use tracing::error;

use crate::components::errors::ApiError;
use crate::components::services::chunk_store::{
    chunk_bucket, chunk_signing_sa, fetch_latest, LatestChunk,
};
use crate::components::services::{gcs_signer, storage};

const LINK_TTL: Duration = Duration::from_secs(15 * 60);

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct ChunkFile {
    url: String,
    sha256: String,
    bytes: u64,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct ChunkResponse {
    sha: String,
    format_version: u32,
    synced_at: String,
    json: ChunkFile,
    bin: ChunkFile,
}

fn response_for(latest: &LatestChunk, json_url: String, bin_url: String) -> ChunkResponse {
    ChunkResponse {
        sha: latest.ad_sha.clone(),
        format_version: latest.format_version,
        synced_at: latest.synced_at.clone(),
        json: ChunkFile {
            url: json_url,
            sha256: latest.sha256.clone(),
            bytes: latest.bytes,
        },
        bin: ChunkFile {
            url: bin_url,
            sha256: latest.bin_sha256.clone(),
            bytes: latest.bin_bytes,
        },
    }
}

async fn presign_get(
    client: &aws_sdk_s3::Client,
    bucket: &str,
    key: &str,
) -> Result<String, ApiError> {
    let cfg = PresigningConfig::expires_in(LINK_TTL).map_err(|e| {
        error!(error = ?e, "failed to build presign config for chunk download");
        ApiError::Internal("Failed to generate download links".into())
    })?;
    let request = client
        .get_object()
        .bucket(bucket)
        .key(key)
        .presigned(cfg)
        .await
        .map_err(|e| {
            error!(error = ?e, key, "failed to presign chunk download");
            ApiError::Internal("Failed to generate download links".into())
        })?;
    Ok(request.uri().to_string())
}

/// Any signed-in role may call this; the route sits behind `bearer_auth_middleware`.
pub async fn get_chunk() -> Result<impl Responder, ApiError> {
    let Some(bucket) = chunk_bucket() else {
        return Ok(HttpResponse::NoContent().finish());
    };
    let latest = match fetch_latest().await {
        Ok(Some(latest)) => latest,
        Ok(None) => return Ok(HttpResponse::NoContent().finish()),
        Err(message) => return Err(ApiError::Internal(message)),
    };

    let (json_url, bin_url) = match chunk_signing_sa() {
        Some(sa) => {
            let sign = |key: String| {
                let (bucket, sa) = (bucket.clone(), sa.clone());
                async move {
                    gcs_signer::presign_get(&bucket, &key, &sa, LINK_TTL)
                        .await
                        .map_err(ApiError::Internal)
                }
            };
            (
                sign(latest.path.clone()).await?,
                sign(latest.bin_path.clone()).await?,
            )
        }
        None => {
            let client = storage::build_client().await;
            (
                presign_get(&client, &bucket, &latest.path).await?,
                presign_get(&client, &bucket, &latest.bin_path).await?,
            )
        }
    };
    Ok(HttpResponse::Ok().json(response_for(&latest, json_url, bin_url)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn latest() -> LatestChunk {
        LatestChunk {
            ad_sha: "abc".into(),
            format_version: 3,
            path: "chunk/abc/chunk.json".into(),
            bytes: 1024,
            sha256: "jj".into(),
            bin_path: "chunk/abc/chunk.bin".into(),
            bin_bytes: 2048,
            bin_sha256: "bb".into(),
            synced_at: "2026-10-12T00:00:00Z".into(),
        }
    }

    #[test]
    fn the_response_matches_the_contract_the_phone_reads() {
        let body = response_for(&latest(), "https://j".into(), "https://b".into());
        let value = serde_json::to_value(&body).unwrap();
        assert_eq!(
            value,
            serde_json::json!({
                "sha": "abc",
                "formatVersion": 3,
                "syncedAt": "2026-10-12T00:00:00Z",
                "json": {"url": "https://j", "sha256": "jj", "bytes": 1024},
                "bin": {"url": "https://b", "sha256": "bb", "bytes": 2048},
            })
        );
    }
}
