use aws_config::meta::region::RegionProviderChain;
use aws_config::BehaviorVersion;
use aws_sdk_s3::config::{Credentials, Region};
use aws_sdk_s3::Client;
use std::sync::OnceLock;

/// Bucket names for the app's three logical buckets. Configurable via env so the same
/// code works against AWS, GCS (S3-interop), or DigitalOcean Spaces without a rebuild.
struct StorageBuckets {
    media: String,
    documents: String,
    identity: String,
}

fn buckets() -> &'static StorageBuckets {
    static BUCKETS: OnceLock<StorageBuckets> = OnceLock::new();
    BUCKETS.get_or_init(|| StorageBuckets {
        media: std::env::var("STORAGE_MEDIA_BUCKET").unwrap_or_else(|_| "autodrafter".into()),
        documents: std::env::var("STORAGE_DOCUMENT_BUCKET")
            .unwrap_or_else(|_| "autodrafter-document".into()),
        identity: std::env::var("STORAGE_IDENTITY_BUCKET")
            .unwrap_or_else(|_| "autodrafter-identity".into()),
    })
}

pub fn media_bucket() -> &'static str {
    &buckets().media
}

pub fn document_bucket() -> &'static str {
    &buckets().documents
}

/// Onboarding identity documents (lawyer affidavit/ID/face verification, tech-admin
/// ID/selfie) — the most sensitive upload category, kept in its own bucket so it can
/// carry tighter IAM/CMEK/retention than case-related documents in `document_bucket()`.
pub fn identity_bucket() -> &'static str {
    &buckets().identity
}

/// Builds an S3-compatible client. `STORAGE_ENDPOINT_URL` / `STORAGE_REGION` /
/// `STORAGE_ACCESS_KEY_ID` / `STORAGE_SECRET_ACCESS_KEY` are all optional and fall back
/// to today's AWS-only behavior (plain `AWS_*` env vars / the SDK's default credential
/// chain) when unset — so the same code serves AWS, GCS (S3-interop XML API), or
/// DigitalOcean Spaces purely via env config, with no code change needed to swap
/// providers.
pub async fn build_client() -> Client {
    let region_provider =
        RegionProviderChain::first_try(std::env::var("STORAGE_REGION").ok().map(Region::new))
            .or_default_provider()
            .or_else("ap-southeast-1");

    let mut loader = aws_config::defaults(BehaviorVersion::latest()).region(region_provider);

    if let (Ok(access_key), Ok(secret_key)) = (
        std::env::var("STORAGE_ACCESS_KEY_ID"),
        std::env::var("STORAGE_SECRET_ACCESS_KEY"),
    ) {
        loader = loader.credentials_provider(Credentials::new(
            access_key,
            secret_key,
            None,
            None,
            "storage-env",
        ));
    }

    let config = loader.load().await;
    let mut s3_builder = aws_sdk_s3::config::Builder::from(&config);

    if let Ok(endpoint) = std::env::var("STORAGE_ENDPOINT_URL") {
        // Path-style addressing is required by DO Spaces / GCS interop, harmless for AWS.
        s3_builder = s3_builder.endpoint_url(endpoint).force_path_style(true);
    }

    Client::from_conf(s3_builder.build())
}

/// Builds a public URL for `key` in `bucket`. Uses the AWS virtual-hosted format by
/// default; when `STORAGE_ENDPOINT_URL` is set (GCS-interop / DO Spaces), builds a
/// path-style URL against that endpoint instead, matching `force_path_style` above.
pub fn public_url(bucket: &str, key: &str) -> String {
    match std::env::var("STORAGE_ENDPOINT_URL") {
        Ok(endpoint) => format!("{}/{}/{}", endpoint.trim_end_matches('/'), bucket, key),
        Err(_) => format!("https://{}.s3.amazonaws.com/{}", bucket, key),
    }
}
