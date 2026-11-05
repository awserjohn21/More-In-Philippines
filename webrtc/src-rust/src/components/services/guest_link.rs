//! Rules for a lawyer's guest link: who may still use it, and which pages a guest may reach. A guest
//! who cannot get back in after a reload, or a link that keeps working after the guest left, is
//! decided here. This runs when someone opens a lawyer's /join link, rejoins after leaving, or
//! when a guest's browser calls any page of the app.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use chrono::{DateTime, Duration, Utc};
use rand::RngCore;
use sha2::{Digest, Sha256};

/// How long a guest who left may come back through the same link.
pub const REJOIN_WINDOW_MINUTES: i64 = 10;

/// What the database knows about one link, enough to decide every case.
#[derive(Debug, Clone)]
pub struct LinkFacts {
    /// Only limits an unused link: a guest already inside is governed by the rejoin window.
    pub expires_at: DateTime<Utc>,
    pub guest_npub: Option<String>,
    /// Last renew ping from the guest's page; "left" means these stopped.
    pub last_seen_at: Option<DateTime<Utc>>,
    /// Revoked by the lawyer, the session ended, or the window lapsed earlier.
    pub closed: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Redeem {
    FirstUse,
    Rejoin,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Refusal {
    Expired,
    AlreadyUsed,
    Closed,
}

impl Refusal {
    pub fn code(&self) -> &'static str {
        match self {
            Refusal::Expired => "GUEST_LINK_EXPIRED",
            Refusal::AlreadyUsed => "GUEST_LINK_USED",
            Refusal::Closed => "GUEST_LINK_CLOSED",
        }
    }

    pub fn message(&self) -> &'static str {
        match self {
            Refusal::Expired => "This link has expired. Ask the lawyer for a new one.",
            Refusal::AlreadyUsed => "This link was already used by someone else.",
            Refusal::Closed => "This link no longer works. Ask the lawyer for a new one.",
        }
    }
}

fn within_window(link: &LinkFacts, now: DateTime<Utc>) -> bool {
    link.last_seen_at
        .is_some_and(|seen| now - seen <= Duration::minutes(REJOIN_WINDOW_MINUTES))
}

pub fn decide_redeem(link: &LinkFacts, now: DateTime<Utc>, npub: &str) -> Result<Redeem, Refusal> {
    if link.closed {
        return Err(Refusal::Closed);
    }
    match &link.guest_npub {
        None if now >= link.expires_at => Err(Refusal::Expired),
        None => Ok(Redeem::FirstUse),
        Some(bound) if bound != npub => Err(Refusal::AlreadyUsed),
        Some(_) if within_window(link, now) => Ok(Redeem::Rejoin),
        Some(_) => Err(Refusal::Closed),
    }
}

/// Whether a signed-in guest may still use the room: the same rule as rejoining.
pub fn guest_may_stay(link: &LinkFacts, now: DateTime<Utc>, npub: &str) -> bool {
    decide_redeem(link, now, npub) == Ok(Redeem::Rejoin)
}

/// 32 bytes from the OS generator: the token is the link's only secret.
pub fn new_token() -> String {
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Only this is stored, so a database leak yields no working links.
pub fn hash_token(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

pub fn link_lifetime_hours(requested: i64) -> Option<i64> {
    matches!(requested, 1 | 24 | 168).then_some(requested)
}

pub fn clean_display_name(raw: &str) -> String {
    let name: String = raw.trim().chars().take(60).collect();
    if name.is_empty() {
        "Guest".to_string()
    } else {
        name
    }
}

/// Default-deny: a guest token is refused by every route except the ones the room page needs.
/// A new route a guest must reach is added here on purpose, never by accident.
pub fn guest_path_allowed(path: &str) -> bool {
    const EXACT: &[&str] = &[
        "/api/verify_bearer",
        "/api/turn_credentials",
        "/api/guest/renew",
        "/api/logout",
    ];
    if EXACT.contains(&path) {
        return true;
    }
    let segments: Vec<&str> = path.trim_start_matches('/').split('/').collect();
    match segments.as_slice() {
        ["api", "rooms", id, "access"] => id.parse::<i32>().is_ok(),
        ["ws", "rooms", id, "occupancy"] => id.parse::<i32>().is_ok(),
        ["api", "session_documents", id, rest @ ..] => id.parse::<i32>().is_ok() && rest.len() <= 2,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{Duration, TimeZone, Utc};

    fn at(min: i64) -> chrono::DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 11, 5, 9, 0, 0).unwrap() + Duration::minutes(min)
    }

    fn unused(expires_min: i64) -> LinkFacts {
        LinkFacts {
            expires_at: at(expires_min),
            guest_npub: None,
            last_seen_at: None,
            closed: false,
        }
    }

    fn used_by(npub: &str, last_seen_min: i64) -> LinkFacts {
        LinkFacts {
            expires_at: at(60),
            guest_npub: Some(npub.to_string()),
            last_seen_at: Some(at(last_seen_min)),
            closed: false,
        }
    }

    #[test]
    fn an_unused_link_binds_to_the_first_guest() {
        assert_eq!(
            decide_redeem(&unused(60), at(0), "npub1a"),
            Ok(Redeem::FirstUse)
        );
    }

    #[test]
    fn an_unused_link_past_its_expiry_is_refused() {
        assert_eq!(
            decide_redeem(&unused(60), at(60), "npub1a"),
            Err(Refusal::Expired)
        );
    }

    #[test]
    fn the_same_guest_rejoins_within_ten_minutes_of_leaving() {
        assert_eq!(
            decide_redeem(&used_by("npub1a", 0), at(10), "npub1a"),
            Ok(Redeem::Rejoin)
        );
    }

    #[test]
    fn after_ten_minutes_away_the_link_is_closed() {
        assert_eq!(
            decide_redeem(&used_by("npub1a", 0), at(11), "npub1a"),
            Err(Refusal::Closed)
        );
    }

    #[test]
    fn a_second_person_cannot_use_a_link_already_used() {
        assert_eq!(
            decide_redeem(&used_by("npub1a", 0), at(1), "npub1b"),
            Err(Refusal::AlreadyUsed)
        );
    }

    #[test]
    fn the_unused_expiry_does_not_cut_off_a_guest_already_inside() {
        let mut link = used_by("npub1a", 70);
        link.expires_at = at(60);
        assert_eq!(decide_redeem(&link, at(75), "npub1a"), Ok(Redeem::Rejoin));
    }

    #[test]
    fn a_revoked_or_ended_link_is_closed() {
        let mut link = unused(60);
        link.closed = true;
        assert_eq!(decide_redeem(&link, at(0), "npub1a"), Err(Refusal::Closed));
    }

    #[test]
    fn only_the_bound_guest_inside_the_window_may_keep_using_the_room() {
        assert!(guest_may_stay(&used_by("npub1a", 0), at(9), "npub1a"));
        assert!(!guest_may_stay(&used_by("npub1a", 0), at(11), "npub1a"));
        assert!(!guest_may_stay(&used_by("npub1a", 0), at(1), "npub1b"));
    }

    #[test]
    fn tokens_are_43_url_safe_characters_and_never_repeat() {
        let a = new_token();
        let b = new_token();
        assert_eq!(a.len(), 43);
        assert!(a
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
        assert_ne!(a, b);
    }

    #[test]
    fn the_stored_hash_is_not_the_token() {
        let t = new_token();
        let h = hash_token(&t);
        assert_eq!(h.len(), 64);
        assert_ne!(h, t);
        assert_eq!(h, hash_token(&t));
    }

    #[test]
    fn a_guest_reaches_only_the_room_pages() {
        for path in [
            "/api/verify_bearer",
            "/api/turn_credentials",
            "/api/rooms/42/access",
            "/ws/rooms/42/occupancy",
            "/api/session_documents/42",
            "/api/session_documents/42/7/content",
            "/api/guest/renew",
            "/api/logout",
        ] {
            assert!(guest_path_allowed(path), "{path} should be open to a guest");
        }
        for path in [
            "/db_api/user",
            "/api/notifications",
            "/api/chat/conversations",
            "/api/guest_links",
            "/api/rooms",
            "/api/session_documents_admin",
            "/api/presence/heartbeat",
        ] {
            assert!(
                !guest_path_allowed(path),
                "{path} must be closed to a guest"
            );
        }
    }

    #[test]
    fn only_the_three_offered_lifetimes_are_accepted() {
        assert_eq!(link_lifetime_hours(1), Some(1));
        assert_eq!(link_lifetime_hours(24), Some(24));
        assert_eq!(link_lifetime_hours(168), Some(168));
        assert_eq!(link_lifetime_hours(2), None);
    }

    #[test]
    fn a_display_name_is_trimmed_capped_and_never_empty() {
        assert_eq!(clean_display_name("  Ana  "), "Ana");
        assert_eq!(clean_display_name(&"x".repeat(100)).chars().count(), 60);
        assert_eq!(clean_display_name("   "), "Guest");
    }
}
