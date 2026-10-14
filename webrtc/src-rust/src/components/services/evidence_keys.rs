//! Per-submission keys for lawyer verification evidence.
//!
//! VD encrypts each file under a random 256-bit file key and wraps that key with NIP-44 to
//! AD's service key (`EVIDENCE_SERVICE_NSEC`). AD re-wraps it under `EVIDENCE_MASTER_KEY` and
//! stores only that. The identity bucket's retention is locked, so destroying the wrapped key is
//! what makes a decided submission unreadable before its bytes can be deleted.
//!
//! Wrapped keys and evidence objects share one layout: 12-byte nonce, then AES-256-GCM
//! ciphertext and tag. A wrapped key is bound (as AAD) to its submission's manifest event id, so a
//! key moved to another row won't open.

use std::sync::OnceLock;

use aes_gcm::{
    aead::{Aead, AeadCore, KeyInit, OsRng, Payload},
    Aes256Gcm, Key, Nonce,
};
use nostr::nips::nip19::ToBech32;
use nostr::{Keys, PublicKey};
use tracing::warn;
use zeroize::Zeroizing;

/// Version stamped as `key_version` on rows wrapped under the current master key.
pub const KEY_VERSION: i16 = 1;
/// Version of `EVIDENCE_SERVICE_NSEC` that VD wraps to; manifests name it.
pub const SERVICE_KEY_VERSION: i64 = 1;

pub const KEY_LEN: usize = 32;
const NONCE_LEN: usize = 12;
const TAG_LEN: usize = 16;

#[derive(Debug, thiserror::Error)]
pub enum EvidenceKeyError {
    #[error("evidence keys are not configured")]
    Unconfigured,
    #[error("unsupported key version {0}")]
    UnsupportedVersion(i16),
    /// Malformed input or failed authentication; deliberately says nothing more.
    #[error("evidence could not be decrypted")]
    Invalid,
}

struct Config {
    master: Option<[u8; KEY_LEN]>,
    service: Option<Keys>,
}

static CONFIG: OnceLock<Config> = OnceLock::new();

fn parse_key(hex_key: &str) -> Option<[u8; KEY_LEN]> {
    let bytes = Zeroizing::new(hex::decode(hex_key.trim()).ok()?);
    bytes.as_slice().try_into().ok()
}

fn key_binding(manifest_event_id: &str) -> Vec<u8> {
    format!("moreinlaw/evidence-key/v{KEY_VERSION}/{manifest_event_id}").into_bytes()
}

/// Loads both keys once. Unset is allowed (nothing encrypted can exist without them); set but
/// malformed is a startup error, so a typo can't silently disable verification.
pub fn init() -> Result<(), String> {
    // Empty counts as unset: docker-compose.deploy.yaml passes `${VAR:-}`, which sets it to "".
    let read = |name: &str| std::env::var(name).ok().filter(|v| !v.trim().is_empty());
    let master = match read("EVIDENCE_MASTER_KEY") {
        None => None,
        Some(v) => Some(parse_key(&v).ok_or("EVIDENCE_MASTER_KEY must be 64-char hex (32 bytes)")?),
    };
    let service = match read("EVIDENCE_SERVICE_NSEC") {
        None => None,
        Some(v) => Some(
            Keys::parse(v.trim()).map_err(|_| "EVIDENCE_SERVICE_NSEC is not a valid secret key")?,
        ),
    };
    if master.is_none() || service.is_none() {
        warn!("[evidence_keys] EVIDENCE_MASTER_KEY or EVIDENCE_SERVICE_NSEC not set; lawyer verification submissions are disabled");
    }
    CONFIG.get_or_init(|| Config { master, service });
    Ok(())
}

fn config() -> Option<&'static Config> {
    CONFIG.get()
}

fn master_key(version: i16) -> Result<&'static [u8; KEY_LEN], EvidenceKeyError> {
    if version != KEY_VERSION {
        return Err(EvidenceKeyError::UnsupportedVersion(version));
    }
    config()
        .and_then(|c| c.master.as_ref())
        .ok_or(EvidenceKeyError::Unconfigured)
}

pub fn service_keys() -> Result<&'static Keys, EvidenceKeyError> {
    config()
        .and_then(|c| c.service.as_ref())
        .ok_or(EvidenceKeyError::Unconfigured)
}

/// The service key VD wraps to, as an npub. `None` when submissions are disabled.
pub fn service_npub() -> Option<String> {
    config()?.master?;
    service_keys().ok()?.public_key().to_bech32().ok()
}

fn seal(key: &[u8; KEY_LEN], plaintext: &[u8], aad: &[u8]) -> Result<Vec<u8>, EvidenceKeyError> {
    let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
    let ciphertext = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key))
        .encrypt(
            &nonce,
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|_| EvidenceKeyError::Invalid)?;
    Ok([nonce.as_slice(), &ciphertext].concat())
}

fn open(key: &[u8; KEY_LEN], blob: &[u8], aad: &[u8]) -> Result<Vec<u8>, EvidenceKeyError> {
    if blob.len() < NONCE_LEN + TAG_LEN {
        return Err(EvidenceKeyError::Invalid);
    }
    let (nonce, ciphertext) = blob.split_at(NONCE_LEN);
    Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key))
        .decrypt(
            Nonce::from_slice(nonce),
            Payload {
                msg: ciphertext,
                aad,
            },
        )
        .map_err(|_| EvidenceKeyError::Invalid)
}

/// Recovers the file key VD wrapped with NIP-44 v2 from its one-time `wrap_pubkey`. The
/// NIP-44 plaintext is the key as 64-char hex.
pub fn unwrap_from_vd(
    wrap_pubkey_hex: &str,
    payload: &str,
) -> Result<Zeroizing<[u8; KEY_LEN]>, EvidenceKeyError> {
    let sender = PublicKey::from_hex(wrap_pubkey_hex).map_err(|_| EvidenceKeyError::Invalid)?;
    let secret = service_keys()?
        .secret_key()
        .map_err(|_| EvidenceKeyError::Unconfigured)?;
    let hex_key = Zeroizing::new(
        nostr::nips::nip44::decrypt(secret, &sender, payload)
            .map_err(|_| EvidenceKeyError::Invalid)?,
    );
    parse_key(&hex_key)
        .map(Zeroizing::new)
        .ok_or(EvidenceKeyError::Invalid)
}

/// Wraps a file key under the current master key, bound to the submission's manifest event id.
pub fn wrap_for_storage(
    file_key: &[u8; KEY_LEN],
    manifest_event_id: &str,
) -> Result<(Vec<u8>, i16), EvidenceKeyError> {
    let wrapped = seal(
        master_key(KEY_VERSION)?,
        file_key,
        &key_binding(manifest_event_id),
    )?;
    Ok((wrapped, KEY_VERSION))
}

/// A fresh random file key for an object AD itself encrypts.
pub fn generate_file_key() -> Zeroizing<[u8; KEY_LEN]> {
    let key = Aes256Gcm::generate_key(&mut OsRng);
    Zeroizing::new(key.into())
}

/// Encrypts one object under a file key: 12-byte nonce, then ciphertext and tag (empty AAD),
/// the layout VD uses for what it sends us.
pub fn encrypt_object(
    file_key: &[u8; KEY_LEN],
    plaintext: &[u8],
) -> Result<Vec<u8>, EvidenceKeyError> {
    seal(file_key, plaintext, b"")
}

/// Wraps a file key with NIP-44 v2 from the service key to `recipient` (VD's wrapping in
/// reverse); the NIP-44 plaintext is the key as 64-char hex.
pub fn wrap_to_recipient(
    file_key: &[u8; KEY_LEN],
    recipient: &PublicKey,
) -> Result<String, EvidenceKeyError> {
    let secret = service_keys()?
        .secret_key()
        .map_err(|_| EvidenceKeyError::Unconfigured)?;
    let hex_key = Zeroizing::new(hex::encode(file_key));
    nostr::nips::nip44::encrypt(
        secret,
        recipient,
        hex_key.as_str(),
        nostr::nips::nip44::Version::V2,
    )
    .map_err(|_| EvidenceKeyError::Invalid)
}

/// Unwraps a file key stored by `wrap_for_storage`.
pub fn unwrap_from_storage(
    wrapped_key: &[u8],
    key_version: i16,
    manifest_event_id: &str,
) -> Result<Zeroizing<[u8; KEY_LEN]>, EvidenceKeyError> {
    let raw = Zeroizing::new(open(
        master_key(key_version)?,
        wrapped_key,
        &key_binding(manifest_event_id),
    )?);
    raw.as_slice()
        .try_into()
        .map(Zeroizing::new)
        .map_err(|_| EvidenceKeyError::Invalid)
}

/// Decrypts one evidence object with its (unwrapped) file key.
pub fn decrypt_object(
    file_key: &[u8; KEY_LEN],
    object: &[u8],
) -> Result<Vec<u8>, EvidenceKeyError> {
    open(file_key, object, b"")
}

/// Unwraps a stored file key and decrypts one of its evidence objects.
pub fn decrypt_evidence(
    wrapped_key: &[u8],
    key_version: i16,
    manifest_event_id: &str,
    object: &[u8],
) -> Result<Vec<u8>, EvidenceKeyError> {
    let file_key = unwrap_from_storage(wrapped_key, key_version, manifest_event_id)?;
    open(&file_key, object, b"")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_and_tamper_detection() {
        let master = [7u8; KEY_LEN];
        let file_key = [9u8; KEY_LEN];
        let binding = key_binding("event-a");
        let wrapped = seal(&master, &file_key, &binding).unwrap();
        let object = seal(&file_key, b"%PDF-1.7 affidavit", b"").unwrap();

        let unwrapped: [u8; KEY_LEN] = open(&master, &wrapped, &binding)
            .unwrap()
            .try_into()
            .unwrap();
        assert_eq!(
            open(&unwrapped, &object, b"").unwrap(),
            b"%PDF-1.7 affidavit"
        );

        // A wrapped key copied onto another submission's row doesn't open there.
        assert!(matches!(
            open(&master, &wrapped, &key_binding("event-b")),
            Err(EvidenceKeyError::Invalid)
        ));

        let mut tampered = object.clone();
        *tampered.last_mut().unwrap() ^= 1;
        assert!(matches!(
            open(&file_key, &tampered, b""),
            Err(EvidenceKeyError::Invalid)
        ));
        assert!(matches!(
            open(&[8u8; KEY_LEN], &object, b""),
            Err(EvidenceKeyError::Invalid)
        ));
        assert!(matches!(
            open(&file_key, &[0u8; 10], b""),
            Err(EvidenceKeyError::Invalid)
        ));
    }

    #[test]
    fn wrap_to_recipient_round_trips_to_the_lawyer() {
        // `wrap_to_recipient` reads the configured service key, so this exercises the same
        // primitive directly: service -> lawyer wrap, lawyer unwraps with the service pubkey.
        let service = Keys::generate();
        let lawyer = Keys::generate();
        let file_key = [3u8; KEY_LEN];
        let payload = nostr::nips::nip44::encrypt(
            service.secret_key().unwrap(),
            &lawyer.public_key(),
            hex::encode(file_key),
            nostr::nips::nip44::Version::V2,
        )
        .unwrap();
        let hex_key = nostr::nips::nip44::decrypt(
            lawyer.secret_key().unwrap(),
            &service.public_key(),
            &payload,
        )
        .unwrap();
        assert_eq!(parse_key(&hex_key), Some(file_key));
    }

    #[test]
    fn generated_keys_are_fresh_and_objects_round_trip() {
        let (a, b) = (generate_file_key(), generate_file_key());
        assert_ne!(*a, *b);
        let object = encrypt_object(&a, b"stamped").unwrap();
        assert_eq!(decrypt_object(&a, &object).unwrap(), b"stamped");
        assert!(decrypt_object(&b, &object).is_err());
    }

    #[test]
    fn rejects_unknown_versions_and_malformed_keys() {
        assert!(matches!(
            master_key(KEY_VERSION + 1),
            Err(EvidenceKeyError::UnsupportedVersion(_))
        ));
        assert!(parse_key("abcd").is_none());
        assert!(parse_key(&"zz".repeat(32)).is_none());
        assert!(parse_key(&"ab".repeat(32)).is_some());
    }

    #[test]
    fn nip44_wrap_from_a_one_time_key_round_trips() {
        // What VD does: wrap the hex file key from a throwaway key to the service pubkey.
        let service = Keys::generate();
        let one_time = Keys::generate();
        let file_key = [5u8; KEY_LEN];
        let payload = nostr::nips::nip44::encrypt(
            one_time.secret_key().unwrap(),
            &service.public_key(),
            hex::encode(file_key),
            nostr::nips::nip44::Version::V2,
        )
        .unwrap();

        let hex_key = nostr::nips::nip44::decrypt(
            service.secret_key().unwrap(),
            &one_time.public_key(),
            &payload,
        )
        .unwrap();
        assert_eq!(parse_key(&hex_key), Some(file_key));

        // The wrong service key can't unwrap it.
        let other = Keys::generate();
        assert!(nostr::nips::nip44::decrypt(
            other.secret_key().unwrap(),
            &one_time.public_key(),
            &payload
        )
        .is_err());
    }
}
