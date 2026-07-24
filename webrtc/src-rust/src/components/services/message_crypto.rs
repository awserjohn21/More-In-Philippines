//! Server-side encryption-at-rest for chat messages (AES-256-GCM).
//!
//! Chat content is stored in Postgres as ciphertext + a per-message nonce
//! (`chat_messages.content_ciphertext` / `content_nonce`). The backend holds the
//! key — read from `CHAT_ENCRYPTION_KEY` — and decrypts on demand when serving
//! history or for compliance/audit export. This is NOT end-to-end: the platform
//! can read content, which is what enables retention and review.
//!
//! All encrypt/decrypt funnels through this module so nonce generation is never
//! hand-rolled (a reused nonce breaks GCM confidentiality).

use aes_gcm::{
    aead::{Aead, AeadCore, KeyInit, OsRng},
    Aes256Gcm, Key, Nonce,
};
use tracing::{error, warn};

/// Errors are intentionally opaque — they never carry plaintext or key material.
#[derive(Debug)]
pub enum CryptoError {
    /// `CHAT_ENCRYPTION_KEY` env var is not set.
    KeyMissing,
    /// Key is not valid 64-char hex decoding to exactly 32 bytes.
    KeyInvalid,
    /// AEAD encryption failed (should not happen for valid input).
    EncryptFailed,
    /// AEAD decryption/authentication failed, or stored nonce was malformed.
    DecryptFailed,
    /// Stored `enc_version` is not handled by this build.
    UnsupportedVersion,
}

/// Current encryption scheme version stamped onto new rows. Bump alongside a key
/// rotation; `decrypt_message` branches on the stored value.
pub const ENC_VERSION: i16 = 1;

const KEY_LEN: usize = 32;

/// Shared chat encryption key, injected as `web::Data<ChatKey>` and held by the
/// chat actor. Loaded and validated once at startup via [`load_key`].
#[derive(Clone)]
pub struct ChatKey(pub [u8; KEY_LEN]);

/// Loads and validates the 32-byte key from `CHAT_ENCRYPTION_KEY` (64-char hex).
///
/// Cheap enough to call per-operation, but call it once at startup so a missing
/// or malformed key fails the boot loud and fast (per the error-handling contract)
/// rather than on the first message.
pub fn load_key() -> Result<[u8; KEY_LEN], CryptoError> {
    let hex_key = std::env::var("CHAT_ENCRYPTION_KEY").map_err(|_| {
        error!("[chat-crypto] CHAT_ENCRYPTION_KEY not set");
        CryptoError::KeyMissing
    })?;

    let bytes = hex::decode(hex_key.trim()).map_err(|_| {
        error!("[chat-crypto] CHAT_ENCRYPTION_KEY is not valid hex");
        CryptoError::KeyInvalid
    })?;

    let arr: [u8; KEY_LEN] = bytes.as_slice().try_into().map_err(|_| {
        error!(
            len = bytes.len(),
            "[chat-crypto] CHAT_ENCRYPTION_KEY must decode to exactly 32 bytes"
        );
        CryptoError::KeyInvalid
    })?;

    Ok(arr)
}

/// Encrypts `plaintext`, returning `(ciphertext_with_tag, nonce)`.
///
/// A fresh 12-byte nonce is generated per call via the OS RNG and returned so the
/// caller can persist it alongside the ciphertext.
pub fn encrypt_message(
    key: &[u8; KEY_LEN],
    plaintext: &str,
) -> Result<(Vec<u8>, Vec<u8>), CryptoError> {
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
    let ciphertext = cipher.encrypt(&nonce, plaintext.as_bytes()).map_err(|_| {
        error!("[chat-crypto] message encryption failed");
        CryptoError::EncryptFailed
    })?;
    Ok((ciphertext, nonce.to_vec()))
}

/// Decrypts a stored row. `enc_version` selects the scheme (only `1` exists today).
pub fn decrypt_message(
    key: &[u8; KEY_LEN],
    ciphertext: &[u8],
    nonce: &[u8],
    enc_version: i16,
) -> Result<String, CryptoError> {
    if enc_version != ENC_VERSION {
        warn!(
            enc_version,
            "[chat-crypto] unsupported message encryption version"
        );
        return Err(CryptoError::UnsupportedVersion);
    }
    if nonce.len() != 12 {
        warn!(
            nonce_len = nonce.len(),
            "[chat-crypto] stored nonce has unexpected length"
        );
        return Err(CryptoError::DecryptFailed);
    }

    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    let nonce = Nonce::from_slice(nonce);
    let plaintext = cipher.decrypt(nonce, ciphertext).map_err(|_| {
        // Do not log ciphertext/key. A failure here means tampering or key mismatch.
        warn!("[chat-crypto] message decryption failed");
        CryptoError::DecryptFailed
    })?;

    String::from_utf8(plaintext).map_err(|_| {
        warn!("[chat-crypto] decrypted message was not valid UTF-8");
        CryptoError::DecryptFailed
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_succeeds() {
        let key = [7u8; 32];
        let (ct, nonce) = encrypt_message(&key, "attorney-client privileged").unwrap();
        assert_ne!(ct.as_slice(), b"attorney-client privileged");
        let pt = decrypt_message(&key, &ct, &nonce, ENC_VERSION).unwrap();
        assert_eq!(pt, "attorney-client privileged");
    }

    #[test]
    fn wrong_key_fails() {
        let (ct, nonce) = encrypt_message(&[1u8; 32], "secret").unwrap();
        assert!(decrypt_message(&[2u8; 32], &ct, &nonce, ENC_VERSION).is_err());
    }

    #[test]
    fn nonces_differ_per_message() {
        let key = [3u8; 32];
        let (_, n1) = encrypt_message(&key, "a").unwrap();
        let (_, n2) = encrypt_message(&key, "a").unwrap();
        assert_ne!(n1, n2, "each message must get a fresh nonce");
    }
}
