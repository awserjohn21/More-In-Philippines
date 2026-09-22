//! Blob read/write for the documents bucket (session documents).
//!
//! Same shape as `blossom_store`, which is messaging-bucket-only, including its
//! local-filesystem fallback for environments with no S3 credentials
//! (`storage::use_local_fs_store`). Kept separate rather than parameterising that module by
//! bucket, so this change cannot affect chat attachments — converging the two is a safe job
//! for whoever can actually exercise storage.
//!
//! Unlike chat blobs, these are plaintext and keyed by uuid, so the real MIME is stored and
//! writes are not idempotent-by-content.

use aws_sdk_s3::primitives::ByteStream;
use tracing::info;

use super::storage::{build_client, document_bucket, local_fs_store_root, use_local_fs_store};

#[derive(Debug, thiserror::Error)]
pub enum SessionDocStoreError {
    #[error("session document store I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("session document store error: {0}")]
    Backend(String),
}

fn local_fs_path(key: &str) -> std::path::PathBuf {
    local_fs_store_root().join(document_bucket()).join(key)
}

pub async fn put(key: &str, bytes: Vec<u8>, mime: &str) -> Result<(), SessionDocStoreError> {
    let size = bytes.len();
    if use_local_fs_store() {
        let path = local_fs_path(key);
        if let Some(parent) = path.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        tokio::fs::write(&path, bytes).await?;
        info!(key = %key, size_bytes = size, path = %path.display(), "[session_doc_store] wrote to LOCAL-FS store");
        return Ok(());
    }

    build_client()
        .await
        .put_object()
        .bucket(document_bucket())
        .key(key)
        .body(ByteStream::from(bytes))
        .content_type(mime)
        .send()
        .await
        .map_err(|e| SessionDocStoreError::Backend(e.to_string()))?;

    info!(key = %key, size_bytes = size, bucket = %document_bucket(), "[session_doc_store] wrote to real bucket");
    Ok(())
}

/// `Ok(None)` when the object is gone — a row whose bytes vanished must read as missing, not
/// as an error, so the handler can 404 rather than 500.
pub async fn get(key: &str) -> Result<Option<Vec<u8>>, SessionDocStoreError> {
    if use_local_fs_store() {
        return match tokio::fs::read(local_fs_path(key)).await {
            Ok(bytes) => Ok(Some(bytes)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        };
    }

    match build_client()
        .await
        .get_object()
        .bucket(document_bucket())
        .key(key)
        .send()
        .await
    {
        Ok(output) => Ok(Some(
            output
                .body
                .collect()
                .await
                .map_err(|e| SessionDocStoreError::Backend(e.to_string()))?
                .into_bytes()
                .to_vec(),
        )),
        Err(e) if e.as_service_error().is_some_and(|se| se.is_no_such_key()) => Ok(None),
        Err(e) => Err(SessionDocStoreError::Backend(e.to_string())),
    }
}

/// Idempotent: already-gone is `Ok(())`, so the retention sweep can retry after a partial
/// failure without wedging.
pub async fn delete(key: &str) -> Result<(), SessionDocStoreError> {
    if use_local_fs_store() {
        return match tokio::fs::remove_file(local_fs_path(key)).await {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.into()),
        };
    }

    build_client()
        .await
        .delete_object()
        .bucket(document_bucket())
        .key(key)
        .send()
        .await
        .map_err(|e| SessionDocStoreError::Backend(e.to_string()))?;

    info!(key = %key, bucket = %document_bucket(), "[session_doc_store] permanently deleted");
    Ok(())
}
