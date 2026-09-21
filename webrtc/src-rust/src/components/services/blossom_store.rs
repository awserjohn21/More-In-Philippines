//! Blob read/write for the messaging bucket (AD-101 M5).
//!
//! Wraps `services::storage` with a local-filesystem fallback for CI/dev environments that have
//! no S3-shaped credentials configured at all -- see `storage::use_local_fs_store`. Every path
//! here operates on the messaging bucket only; `media_bucket()` still goes through the existing
//! presign flow in `api/aws.rs`, untouched. `session_doc_store` is the same shape against the
//! documents bucket -- worth converging with this module once someone can exercise storage.

use super::storage::{build_client, local_fs_store_root, messaging_bucket, use_local_fs_store};
use aws_sdk_s3::primitives::ByteStream;
use tracing::info;

#[derive(Debug, thiserror::Error)]
pub enum BlobStoreError {
    #[error("blob store I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("blob store error: {0}")]
    Backend(String),
}

fn local_fs_path(key: &str) -> std::path::PathBuf {
    local_fs_store_root().join(messaging_bucket()).join(key)
}

/// Writes `bytes` to the messaging bucket under `key` (the ciphertext's sha256 + extension).
/// Overwrites are harmless -- keys are content-addressed, so a second write of the same key is
/// always the same bytes.
pub async fn put_blob(key: &str, bytes: Vec<u8>) -> Result<(), BlobStoreError> {
    let size = bytes.len();
    if use_local_fs_store() {
        let path = local_fs_path(key);
        if let Some(parent) = path.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        tokio::fs::write(&path, bytes).await?;
        info!(sha256 = %key, size_bytes = size, path = %path.display(), "[blossom_store] wrote blob to LOCAL-FS store");
        return Ok(());
    }

    let client = build_client().await;
    client
        .put_object()
        .bucket(messaging_bucket())
        .key(key)
        .body(ByteStream::from(bytes))
        .content_type("application/octet-stream")
        .send()
        .await
        .map_err(|e| BlobStoreError::Backend(e.to_string()))?;

    info!(sha256 = %key, size_bytes = size, bucket = %messaging_bucket(), "[blossom_store] wrote blob to GCS (real bucket)");
    Ok(())
}

/// Reads the blob at `key`, or `Ok(None)` if it does not exist.
pub async fn get_blob(key: &str) -> Result<Option<Vec<u8>>, BlobStoreError> {
    if use_local_fs_store() {
        return match tokio::fs::read(local_fs_path(key)).await {
            Ok(bytes) => Ok(Some(bytes)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        };
    }

    let client = build_client().await;
    match client
        .get_object()
        .bucket(messaging_bucket())
        .key(key)
        .send()
        .await
    {
        Ok(output) => {
            let bytes = output
                .body
                .collect()
                .await
                .map_err(|e| BlobStoreError::Backend(e.to_string()))?
                .into_bytes()
                .to_vec();
            Ok(Some(bytes))
        }
        Err(e) if e.as_service_error().is_some_and(|se| se.is_no_such_key()) => Ok(None),
        Err(e) => Err(BlobStoreError::Backend(e.to_string())),
    }
}

/// Permanently deletes the blob at `key` (AD-101 Phase 6 lifecycle erasure, `services::
/// attachment_lifecycle`). This is real, irreversible storage deletion -- distinct from
/// "withdrawal", which never touches storage and only sets a DB flag. `Ok(())` if the object was
/// already gone (idempotent, since the sweeper may retry after a partial failure).
pub async fn delete_blob(key: &str) -> Result<(), BlobStoreError> {
    if use_local_fs_store() {
        return match tokio::fs::remove_file(local_fs_path(key)).await {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.into()),
        };
    }

    let client = build_client().await;
    client
        .delete_object()
        .bucket(messaging_bucket())
        .key(key)
        .send()
        .await
        .map_err(|e| BlobStoreError::Backend(e.to_string()))?;

    info!(sha256 = %key, bucket = %messaging_bucket(), "[blossom_store] permanently deleted blob");
    Ok(())
}

/// True if a blob already exists at `key` -- used for content-addressed dedup (skip re-writing
/// identical bytes on upload) and by the mirror handler to confirm a pulled fetch actually
/// landed. Uses HEAD, not a full read, so it stays cheap for large blobs.
pub async fn blob_exists(key: &str) -> Result<bool, BlobStoreError> {
    if use_local_fs_store() {
        return Ok(local_fs_path(key).exists());
    }

    let client = build_client().await;
    match client
        .head_object()
        .bucket(messaging_bucket())
        .key(key)
        .send()
        .await
    {
        Ok(_) => Ok(true),
        Err(e) if e.as_service_error().is_some_and(|se| se.is_not_found()) => Ok(false),
        Err(e) => Err(BlobStoreError::Backend(e.to_string())),
    }
}
