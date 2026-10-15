//! Keyed hash of an IBP roll number, used to recognise the same lawyer on a new key.
//! The roll number itself is never stored; only this HMAC is, under `ROLL_NUMBER_HMAC_KEY`.

use hmac::{Hmac, Mac};
use sha2::Sha256;
use std::sync::OnceLock;

const KEY_LEN: usize = 32;

static KEY: OnceLock<Option<[u8; KEY_LEN]>> = OnceLock::new();

fn parse_key(hex_key: &str) -> Option<[u8; KEY_LEN]> {
    hex::decode(hex_key.trim()).ok()?.try_into().ok()
}

/// Unset/empty disables linking; set but malformed is a startup error.
pub fn init() -> Result<(), String> {
    let key = match std::env::var("ROLL_NUMBER_HMAC_KEY")
        .ok()
        .filter(|v| !v.trim().is_empty())
    {
        None => {
            tracing::warn!(
                "[roll_number] ROLL_NUMBER_HMAC_KEY not set; account linking is disabled"
            );
            None
        }
        Some(v) => {
            Some(parse_key(&v).ok_or("ROLL_NUMBER_HMAC_KEY must be 64-char hex (32 bytes)")?)
        }
    };
    let _ = KEY.set(key);
    Ok(())
}

pub fn enabled() -> bool {
    matches!(KEY.get(), Some(Some(_)))
}

/// ASCII alphanumerics, uppercased; an all-digit number loses leading zeros.
pub fn normalize(roll: &str) -> Option<String> {
    let s: String = roll
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect();
    if s.is_empty() {
        return None;
    }
    if s.chars().all(|c| c.is_ascii_digit()) {
        let t = s.trim_start_matches('0');
        return Some(if t.is_empty() { "0".into() } else { t.into() });
    }
    Some(s)
}

fn hmac_with(key: &[u8; KEY_LEN], roll: &str) -> Option<String> {
    let norm = normalize(roll)?;
    let mut mac = Hmac::<Sha256>::new_from_slice(key).ok()?;
    mac.update(norm.as_bytes());
    Some(hex::encode(mac.finalize().into_bytes()))
}

/// `None` when linking is disabled or the number is empty.
pub fn hmac_hex(roll: &str) -> Option<String> {
    hmac_with(KEY.get()?.as_ref()?, roll)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes() {
        assert_eq!(normalize("00123").as_deref(), Some("123"));
        assert_eq!(normalize("000").as_deref(), Some("0"));
        assert_eq!(normalize(" ab-12/c ").as_deref(), Some("AB12C"));
        assert_eq!(normalize("0A1").as_deref(), Some("0A1"));
        assert_eq!(normalize("- /"), None);
    }

    #[test]
    fn hmac_is_stable_and_keyed() {
        let k1 = [1u8; KEY_LEN];
        let k2 = [2u8; KEY_LEN];
        let a = hmac_with(&k1, "00123").unwrap();
        assert_eq!(a.len(), 64);
        assert_eq!(a, hmac_with(&k1, "123").unwrap());
        assert_ne!(a, hmac_with(&k2, "123").unwrap());
        assert!(hmac_with(&k1, "").is_none());
    }

    #[test]
    fn key_parsing() {
        assert!(parse_key(&"ab".repeat(32)).is_some());
        assert!(parse_key("abcd").is_none());
        assert!(parse_key(&"zz".repeat(32)).is_none());
    }
}
