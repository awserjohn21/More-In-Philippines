//! Pro bono codes: derived with HMAC-SHA256, shown as `XXXX-XXXX-XXXX-XXXX`, and stored only as
//! a SHA-256 of the normalised code. The inputs that produced a code are kept on the row so it
//! can be recomputed for display; the code itself is never persisted.
//!
//! Also compiled into the `paywall` crate via `#[path]`, so it must not use `crate::` items.

// Each crate uses a different subset of this shared file.
#![allow(dead_code)]

use hmac::{Hmac, Mac};
use rand::RngCore;
use sha2::{Digest, Sha256};

pub const KEY_ENV: &str = "PROBONO_CODE_HMAC_KEY";
const CROCKFORD: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/// First 10 bytes of the MAC: 80 bits, exactly 16 base32 characters.
const CODE_BYTES: usize = 10;
const CODE_CHARS: usize = 16;
/// Codes minted before HMAC codes were 32 random bytes in hex.
const LEGACY_HEX_CHARS: usize = 64;

#[derive(Clone)]
pub struct CodeKey([u8; 32]);

impl CodeKey {
    pub fn from_hex(s: &str) -> Result<Self, String> {
        let bytes = hex::decode(s.trim())
            .map_err(|_| format!("{KEY_ENV} must be 64 hex characters (32 bytes)"))?;
        let arr: [u8; 32] = bytes
            .try_into()
            .map_err(|_| format!("{KEY_ENV} must be 64 hex characters (32 bytes)"))?;
        Ok(Self(arr))
    }

    /// `Ok(None)` when unset or empty (compose passes `""` for an unset variable); `Err` when
    /// set to something invalid, so a typo fails the boot instead of silently disabling issuing.
    pub fn from_env() -> Result<Option<Self>, String> {
        match std::env::var(KEY_ENV) {
            Ok(v) if !v.trim().is_empty() => Self::from_hex(&v).map(Some),
            _ => Ok(None),
        }
    }
}

pub fn submission_input(
    submission_id: i64,
    client_id: i32,
    lawyer_id: i32,
    approved_at_unix: i64,
) -> String {
    format!("probono:v1:submission:{submission_id}:{client_id}:{lawyer_id}:{approved_at_unix}")
}

pub fn direct_input(lawyer_id: i32, issued_at_unix: i64, nonce_hex: &str) -> String {
    format!("probono:v1:direct:{lawyer_id}:{issued_at_unix}:{nonce_hex}")
}

pub fn new_nonce() -> String {
    let mut b = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut b);
    hex::encode(b)
}

/// The display form of the code for `input`.
pub fn derive_code(key: &CodeKey, input: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(&key.0).expect("HMAC accepts any key length");
    mac.update(input.as_bytes());
    let tag = mac.finalize().into_bytes();
    group(&crockford(&tag[..CODE_BYTES]))
}

fn crockford(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(CODE_CHARS);
    let (mut acc, mut bits) = (0u32, 0u32);
    for &b in bytes {
        acc = (acc << 8) | b as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(CROCKFORD[((acc >> bits) & 31) as usize] as char);
        }
        acc &= (1 << bits) - 1;
    }
    out
}

fn group(s: &str) -> String {
    s.as_bytes()
        .chunks(4)
        .map(|c| std::str::from_utf8(c).unwrap_or_default())
        .collect::<Vec<_>>()
        .join("-")
}

/// The columns a row keeps so its code can be recomputed.
pub struct StoredInputs<'a> {
    pub kind: &'a str,
    pub lawyer_id: i32,
    pub client_id: Option<i32>,
    pub submission_id: Option<i64>,
    pub issued_at_unix: Option<i64>,
    pub nonce: Option<&'a str>,
}

/// `None` for legacy rows and for rows whose inputs were since cleared (a deleted account
/// nulls `reserved_client_id` / `screening_submission_id`).
pub fn recompute(key: &CodeKey, r: &StoredInputs) -> Option<String> {
    let input = match r.kind {
        "submission" => submission_input(
            r.submission_id?,
            r.client_id?,
            r.lawyer_id,
            r.issued_at_unix?,
        ),
        "direct" => direct_input(r.lawyer_id, r.issued_at_unix?, r.nonce?),
        _ => return None,
    };
    Some(derive_code(key, &input))
}

/// Uppercase, drop spaces and dashes, and fold the Crockford look-alikes (O to 0, I and L to 1).
/// The SQL backfill in migration 095 mirrors this.
pub fn normalise(input: &str) -> String {
    input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| match c.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            u => u,
        })
        .collect()
}

/// A normalised new-format code, or a legacy 64-hex one that must keep redeeming.
pub fn is_redeemable_format(normalised: &str) -> bool {
    let new_fmt =
        normalised.len() == CODE_CHARS && normalised.bytes().all(|b| CROCKFORD.contains(&b));
    let legacy =
        normalised.len() == LEGACY_HEX_CHARS && normalised.bytes().all(|b| b.is_ascii_hexdigit());
    new_fmt || legacy
}

pub fn hash_normalised(normalised: &str) -> String {
    hex::encode(Sha256::digest(normalised.as_bytes()))
}

/// Hash of whatever the user typed or pasted.
pub fn hash_input(raw: &str) -> String {
    hash_normalised(&normalise(raw))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key() -> CodeKey {
        CodeKey::from_hex(&"ab".repeat(32)).unwrap()
    }

    #[test]
    fn format_is_four_groups_of_four_crockford_chars() {
        let code = derive_code(&key(), &submission_input(7, 3, 9, 1_700_000_000));
        assert_eq!(code.len(), 19);
        let groups: Vec<_> = code.split('-').collect();
        assert_eq!(groups.len(), 4);
        assert!(groups.iter().all(|g| g.len() == 4));
        assert!(is_redeemable_format(&normalise(&code)));
        assert!(!code.contains(['I', 'L', 'O', 'U']));
    }

    #[test]
    fn derivation_is_deterministic_and_input_sensitive() {
        let a = derive_code(&key(), &submission_input(7, 3, 9, 1));
        assert_eq!(a, derive_code(&key(), &submission_input(7, 3, 9, 1)));
        assert_ne!(a, derive_code(&key(), &submission_input(8, 3, 9, 1)));
        let other = CodeKey::from_hex(&"cd".repeat(32)).unwrap();
        assert_ne!(a, derive_code(&other, &submission_input(7, 3, 9, 1)));
    }

    #[test]
    fn canonical_strings_are_stable() {
        // A change here orphans every stored hash.
        assert_eq!(
            submission_input(7, 3, 9, 1_700_000_000),
            "probono:v1:submission:7:3:9:1700000000"
        );
        assert_eq!(direct_input(9, 5, "ab"), "probono:v1:direct:9:5:ab");
    }

    #[test]
    fn crockford_encodes_known_bytes() {
        assert_eq!(crockford(&[0u8; 10]), "0000000000000000");
        assert_eq!(crockford(&[0xFF; 10]), "ZZZZZZZZZZZZZZZZ");
        assert_eq!(group("0123456789ABCDEF"), "0123-4567-89AB-CDEF");
    }

    #[test]
    fn normalise_folds_case_separators_and_aliases() {
        assert_eq!(normalise(" 01o1-iL2z \n"), "0101112Z");
    }

    #[test]
    fn hash_ignores_presentation() {
        let code = derive_code(&key(), "x");
        let sloppy = code.to_lowercase().replace('-', " ");
        assert_eq!(hash_input(&code), hash_input(&sloppy));
        assert_eq!(hash_input(&code).len(), 64);
    }

    #[test]
    fn legacy_hex_and_garbage() {
        let legacy = "a".repeat(64);
        assert!(is_redeemable_format(&normalise(&legacy)));
        // Same normalisation the migration applies to legacy plaintext before hashing.
        assert_eq!(normalise(&legacy), "A".repeat(64));
        assert_eq!(normalise("SEED-PROBONO-106"), "SEEDPR0B0N0106");
        assert!(!is_redeemable_format("SEEDPR0B0N0106"));
        assert!(!is_redeemable_format("ABCDEFGHJKMNPQR")); // short
        assert!(!is_redeemable_format("UUUUUUUUUUUUUUUU")); // U is not in the alphabet
    }

    #[test]
    fn recompute_matches_issue_and_skips_legacy() {
        let k = key();
        let r = StoredInputs {
            kind: "submission",
            lawyer_id: 9,
            client_id: Some(3),
            submission_id: Some(7),
            issued_at_unix: Some(1),
            nonce: None,
        };
        assert_eq!(
            recompute(&k, &r).unwrap(),
            derive_code(&k, &submission_input(7, 3, 9, 1))
        );
        let cleared = StoredInputs {
            client_id: None,
            ..r
        };
        assert!(recompute(&k, &cleared).is_none());
        let legacy = StoredInputs {
            kind: "legacy",
            ..cleared
        };
        assert!(recompute(&k, &legacy).is_none());
    }

    #[test]
    fn key_parsing() {
        assert!(CodeKey::from_hex("zz").is_err());
        assert!(CodeKey::from_hex(&"ab".repeat(31)).is_err());
        assert!(CodeKey::from_hex(&"ab".repeat(32)).is_ok());
    }

    #[test]
    fn nonce_is_32_hex_and_unique() {
        let (a, b) = (new_nonce(), new_nonce());
        assert_eq!(a.len(), 32);
        assert_ne!(a, b);
    }
}
