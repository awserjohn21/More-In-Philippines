use aws_config::meta::region::RegionProviderChain;
use aws_config::BehaviorVersion;
use aws_sdk_s3::config::{Credentials, Region};
use aws_sdk_s3::Client;
use std::sync::OnceLock;

/// Reads an env var, treating both "unset" and "set to an empty string" as absent.
///
/// `docker-compose.yaml` passes every `STORAGE_*` var as `${VAR:-}`, which sets an *empty
/// string* rather than leaving the var unset. `std::env::var` returns `Ok("")` for that, so a
/// bare `.unwrap_or_else(...)` never fires its default and an `if let Ok(v) = ...` branch still
/// takes the "configured" path with an empty value (AD-101 M5): `media_bucket()` resolved to
/// `""` in CI, and `public_url` built `//bucket/key` off an empty endpoint. Dormant until a
/// Postman collection actually exercised the upload endpoints -- `blossom.json` is the first
/// one that does, so every accessor below is guarded, not just the new messaging one.
fn non_empty_env(key: &str) -> Option<String> {
    std::env::var(key).ok().filter(|v| !v.is_empty())
}

/// Bucket names for the app's logical buckets. Configurable via env so the same
/// code works against AWS, GCS (S3-interop), or DigitalOcean Spaces without a rebuild.
struct StorageBuckets {
    media: String,
    documents: String,
    messaging: String,
    identity: String,
}

fn buckets() -> &'static StorageBuckets {
    static BUCKETS: OnceLock<StorageBuckets> = OnceLock::new();
    BUCKETS.get_or_init(|| StorageBuckets {
        media: non_empty_env("STORAGE_MEDIA_BUCKET").unwrap_or_else(|| "autodrafter".into()),
        documents: non_empty_env("STORAGE_DOCUMENT_BUCKET")
            .unwrap_or_else(|| "autodrafter-document".into()),
        // `check_messaging_bucket` has already failed the boot for a real deployment with none
        // configured, so the fallback here is only ever the local-filesystem folder name.
        messaging: resolve_messaging_bucket(
            non_empty_env("STORAGE_MESSAGING_BUCKET"),
            use_local_fs_store(),
        )
        .unwrap_or_else(|_| LOCAL_MESSAGING_FOLDER.into()),
        identity: non_empty_env("STORAGE_IDENTITY_BUCKET")
            .unwrap_or_else(|| "autodrafter-identity".into()),
    })
}

const LOCAL_MESSAGING_FOLDER: &str = "messaging-local";

/// No built-in bucket name for a real deployment: the old default pointed at another
/// environment's live bucket, so a deploy that forgot the setting wrote client files there
/// without any error. Only the local-filesystem store (CI, local dev) may go without one, and
/// there the name is just a folder.
fn resolve_messaging_bucket(configured: Option<String>, local_fs: bool) -> Result<String, String> {
    match configured {
        Some(name) => Ok(name),
        None if local_fs => Ok(LOCAL_MESSAGING_FOLDER.into()),
        None => Err(
            "STORAGE_MESSAGING_BUCKET is not set. Chat attachments need an explicit bucket \
             when real storage credentials are configured."
                .into(),
        ),
    }
}

/// Startup check so a missing bucket fails the boot loud, not on the first upload.
pub fn check_messaging_bucket() -> Result<(), String> {
    resolve_messaging_bucket(
        non_empty_env("STORAGE_MESSAGING_BUCKET"),
        use_local_fs_store(),
    )
    .map(|_| ())
}

pub fn media_bucket() -> &'static str {
    &buckets().media
}

pub fn document_bucket() -> &'static str {
    &buckets().documents
}

/// The chat-attachment messaging bucket (AD-101 M5). Unlike `media_bucket()`/
/// `document_bucket()`, which back presigned client uploads, the backend streams bytes into
/// and out of this bucket itself -- see `api/blossom.rs` -- and never presigns it or hands out
/// a public URL for it.
pub fn messaging_bucket() -> &'static str {
    &buckets().messaging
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
        RegionProviderChain::first_try(non_empty_env("STORAGE_REGION").map(Region::new))
            .or_default_provider()
            .or_else("ap-southeast-1");

    let mut loader = aws_config::defaults(BehaviorVersion::latest()).region(region_provider);

    if let (Some(access_key), Some(secret_key)) = (
        non_empty_env("STORAGE_ACCESS_KEY_ID"),
        non_empty_env("STORAGE_SECRET_ACCESS_KEY"),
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

    if let Some(endpoint) = non_empty_env("STORAGE_ENDPOINT_URL") {
        // Path-style addressing is required by DO Spaces / GCS interop, harmless for AWS.
        s3_builder = s3_builder.endpoint_url(endpoint).force_path_style(true);
    }

    Client::from_conf(s3_builder.build())
}

/// Whether nothing S3-shaped is configured at all -- no endpoint, no explicit `STORAGE_*`
/// credentials, no `AWS_*` credentials. True in CI/`.env.test` today (AD-101 M5): there is no
/// MinIO service in `docker-compose.yaml` and no `STORAGE_*` vars in `.env.test`, so without a
/// local-filesystem fallback, `blossom.json` would try to hit real AWS with no credentials and
/// fail every test. Never true in a real deployment, which always sets at least one of these.
pub fn use_local_fs_store() -> bool {
    non_empty_env("STORAGE_ENDPOINT_URL").is_none()
        && non_empty_env("STORAGE_ACCESS_KEY_ID").is_none()
        && non_empty_env("AWS_ACCESS_KEY_ID").is_none()
}

/// Root directory for the local-filesystem blob store fallback (see `use_local_fs_store`).
pub fn local_fs_store_root() -> std::path::PathBuf {
    std::env::var("STORAGE_LOCAL_FS_DIR")
        .unwrap_or_else(|_| "./data/blob-store".into())
        .into()
}

/// Builds a public URL for `key` in `bucket`. Uses the AWS virtual-hosted format by
/// default; when `STORAGE_ENDPOINT_URL` is set (GCS-interop / DO Spaces), builds a
/// path-style URL against that endpoint instead, matching `force_path_style` above.
pub fn public_url(bucket: &str, key: &str) -> String {
    match non_empty_env("STORAGE_ENDPOINT_URL") {
        Some(endpoint) => format!("{}/{}/{}", endpoint.trim_end_matches('/'), bucket, key),
        None => format!("https://{}.s3.amazonaws.com/{}", bucket, key),
    }
}

#[cfg(test)]
mod tests {
    use super::resolve_messaging_bucket;

    #[test]
    fn a_configured_bucket_is_used_as_is() {
        assert_eq!(
            resolve_messaging_bucket(Some("moreinlaw-messaging".into()), false).unwrap(),
            "moreinlaw-messaging"
        );
    }

    #[test]
    fn a_real_deployment_with_no_bucket_refuses_to_start() {
        let err = resolve_messaging_bucket(None, false).unwrap_err();
        assert!(err.contains("STORAGE_MESSAGING_BUCKET"));
    }

    #[test]
    fn the_local_fs_store_needs_no_bucket_but_never_borrows_a_real_one() {
        let name = resolve_messaging_bucket(None, true).unwrap();
        assert_ne!(name, "autovisiondrafter-messaging-001");
    }
}
