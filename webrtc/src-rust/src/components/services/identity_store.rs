//! Reads and deletion for the identity bucket (affidavits, ID cards, verification photographs).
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
    #[error("object not found")]
    NotFound,
    #[error("object too large ({0} bytes)")]
    TooLarge(u64),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

fn local_fs_path(key: &str) -> std::path::PathBuf {
    local_fs_store_root().join(identity_bucket()).join(key)
}

/// The S3 SDK builds a request URI from the key and **panics** on one it cannot parse rather
/// than returning an error, so an oversized or non-key value has to be refused here. These
/// columns are polymorphic -- a 2 MB `data:` URL in place of a key is legal elsewhere in the
/// codebase -- and a panic in a background worker takes the process with it.
const MAX_KEY_LEN: usize = 1024;

/// Evidence is decrypted in memory, so reads are capped well above any real scan.
const MAX_OBJECT_BYTES: u64 = 25 * 1024 * 1024;

fn check_key(key: &str) -> Result<(), IdentityStoreError> {
    if key.is_empty() || key.len() > MAX_KEY_LEN || key.contains("://") || key.starts_with("data:")
    {
        return Err(IdentityStoreError::Backend(format!(
            "refusing: not an object key (len {})",
            key.len()
        )));
    }
    Ok(())
}

/// Reads a whole object, refusing anything over `MAX_OBJECT_BYTES`.
pub async fn get(key: &str) -> Result<Vec<u8>, IdentityStoreError> {
    check_key(key)?;
    let too_large = IdentityStoreError::TooLarge;

    if use_local_fs_store() {
        let path = local_fs_path(key);
        let len = match tokio::fs::metadata(&path).await {
            Ok(m) => m.len(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Err(IdentityStoreError::NotFound)
            }
            Err(e) => return Err(e.into()),
        };
        if len > MAX_OBJECT_BYTES {
            return Err(too_large(len));
        }
        return Ok(tokio::fs::read(path).await?);
    }

    let out = build_client()
        .await
        .get_object()
        .bucket(identity_bucket())
        .key(key)
        .send()
        .await
        .map_err(|e| {
            if e.as_service_error().is_some_and(|s| s.is_no_such_key()) {
                IdentityStoreError::NotFound
            } else {
                IdentityStoreError::Backend(e.to_string())
            }
        })?;
    let len = out.content_length().unwrap_or(0).max(0) as u64;
    if len > MAX_OBJECT_BYTES {
        return Err(too_large(len));
    }
    // The length header can be missing or wrong, so the cap is enforced on what is actually read.
    let mut body = out.body;
    let mut buf = Vec::with_capacity(len as usize);
    while let Some(chunk) = body
        .try_next()
        .await
        .map_err(|e| IdentityStoreError::Backend(e.to_string()))?
    {
        let read = (buf.len() + chunk.len()) as u64;
        if read > MAX_OBJECT_BYTES {
            return Err(too_large(read));
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(buf)
}

/// Writes a whole object (ciphertext only), replacing any existing one.
pub async fn put(key: &str, body: Vec<u8>) -> Result<(), IdentityStoreError> {
    check_key(key)?;

    if use_local_fs_store() {
        let path = local_fs_path(key);
        if let Some(dir) = path.parent() {
            tokio::fs::create_dir_all(dir).await?;
        }
        return Ok(tokio::fs::write(path, body).await?);
    }

    build_client()
        .await
        .put_object()
        .bucket(identity_bucket())
        .key(key)
        .content_type("application/octet-stream")
        .body(body.into())
        .send()
        .await
        .map_err(|e| IdentityStoreError::Backend(e.to_string()))?;
    Ok(())
}

/// Idempotent: already-gone is `Ok(())`, so a retry after a partial failure converges.
pub async fn delete(key: &str) -> Result<(), IdentityStoreError> {
    check_key(key)?;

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

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn refuses_values_that_are_not_object_keys() {
        // A 2 MB data: URL reached this function once and panicked inside the AWS SDK, taking
        // the backend down. Each of these must be refused before any request is built.
        let inline = format!("data:image/jpeg;base64,{}", "A".repeat(4096));
        for bad in [
            "",
            inline.as_str(),
            "https://blossom.example/abc",
            "x".repeat(MAX_KEY_LEN + 1).as_str(),
        ] {
            assert!(delete(bad).await.is_err(), "{:.40} should be refused", bad);
            assert!(get(bad).await.is_err(), "{:.40} should be refused", bad);
        }
    }
}
