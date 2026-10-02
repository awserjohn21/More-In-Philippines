//! Deletion for the identity bucket (affidavits, ID cards, verification photographs).
//!
//! Uploads reach that bucket through presigned URLs in `api/aws.rs`, which gave it no delete
//! path at all — the objects were unreachable once written. This supplies one, for
//! `affidavit_evidence_retention`.

use tracing::info;

use super::storage::{build_client, identity_bucket, local_fs_store_root, use_local_fs_store};

#[derive(Debug, thiserror::Error)]
pub enum IdentityStoreError {
    #[error("identity store backend error: {0}")]
    Backend(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

fn local_fs_path(key: &str) -> std::path::PathBuf {
    local_fs_store_root().join(identity_bucket()).join(key)
}

/// Idempotent: already-gone is `Ok(())`, so a retry after a partial failure converges.
pub async fn delete(key: &str) -> Result<(), IdentityStoreError> {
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
        .bucket(identity_bucket())
        .key(key)
        .send()
        .await
        .map_err(|e| IdentityStoreError::Backend(e.to_string()))?;

    info!(key = %key, bucket = %identity_bucket(), "[identity_store] permanently deleted");
    Ok(())
}
