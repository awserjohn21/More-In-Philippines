//! Rules for a lawyer's shared guest link: who may still use it, and which pages a guest may reach.
//! A guest who cannot get back in after a reload, or a link that keeps working after the meeting
//! ended, is decided here. This runs when someone opens a lawyer's /join link, comes back after
//! leaving, or when a guest's browser calls any page of the app.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use chrono::{DateTime, Duration, Utc};
use rand::RngCore;
use sha2::{Digest, Sha256};

/// How long a guest who left may come back through the same link.
pub const REJOIN_WINDOW_MINUTES: i64 = 15;

/// What the database knows about one shared link.
#[derive(Debug, Clone)]
pub struct LinkFacts {
    /// Only limits new guests: one already inside is governed by the rejoin window.
    pub expires_at: DateTime<Utc>,
    /// Revoked by the lawyer or the meeting ended.
    pub closed: bool,
}

/// One guest's visit through a link, keyed by their throwaway key.
#[derive(Debug, Clone)]
pub struct SessionFacts {
    /// Last renew ping from the guest's page; "left" means these stopped.
    pub last_seen_at: DateTime<Utc>,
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
    Closed,
}

impl Refusal {
    pub fn code(&self) -> &'static str {
        match self {
            Refusal::Expired => "GUEST_LINK_EXPIRED",
            Refusal::Closed => "GUEST_LINK_CLOSED",
        }
    }

    pub fn message(&self) -> &'static str {
        match self {
            Refusal::Expired => "This link has expired. Ask the lawyer for a new one.",
            Refusal::Closed => "This link no longer works. Ask the lawyer for a new one.",
        }
    }
}

fn within_window(session: &SessionFacts, now: DateTime<Utc>) -> bool {
    now - session.last_seen_at <= Duration::minutes(REJOIN_WINDOW_MINUTES)
}

pub fn decide_redeem(
    link: &LinkFacts,
    session: Option<&SessionFacts>,
    now: DateTime<Utc>,
) -> Result<Redeem, Refusal> {
    if link.closed {
        return Err(Refusal::Closed);
    }
    match session {
        None if now >= link.expires_at => Err(Refusal::Expired),
        None => Ok(Redeem::FirstUse),
        Some(s) if !s.closed && within_window(s, now) => Ok(Redeem::Rejoin),
        Some(_) => Err(Refusal::Closed),
    }
}

/// Whether a signed-in guest may still use the room: the same rule as rejoining.
pub fn guest_may_stay(link: &LinkFacts, session: &SessionFacts, now: DateTime<Utc>) -> bool {
    decide_redeem(link, Some(session), now) == Ok(Redeem::Rejoin)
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
        "/api/guest/leave",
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

    fn open_link(expires_min: i64) -> LinkFacts {
        LinkFacts {
            expires_at: at(expires_min),
            closed: false,
        }
    }

    fn seen_at(min: i64) -> SessionFacts {
        SessionFacts {
            last_seen_at: at(min),
            closed: false,
        }
    }

    #[test]
    fn a_new_guest_on_an_open_link_is_let_in() {
        assert_eq!(
            decide_redeem(&open_link(60), None, at(0)),
            Ok(Redeem::FirstUse)
        );
    }

    #[test]
    fn a_second_guest_on_the_same_link_is_let_in_too() {
        // The first guest's session is another npub's row, so this npub has none.
        assert_eq!(
            decide_redeem(&open_link(60), None, at(5)),
            Ok(Redeem::FirstUse)
        );
    }

    #[test]
    fn a_guest_with_a_session_seen_within_fifteen_minutes_rejoins() {
        assert_eq!(
            decide_redeem(&open_link(60), Some(&seen_at(0)), at(15)),
            Ok(Redeem::Rejoin)
        );
    }

    #[test]
    fn a_lapsed_or_left_session_is_refused() {
        assert_eq!(
            decide_redeem(&open_link(60), Some(&seen_at(0)), at(16)),
            Err(Refusal::Closed)
        );
        let mut left = seen_at(0);
        left.closed = true;
        assert_eq!(
            decide_redeem(&open_link(60), Some(&left), at(1)),
            Err(Refusal::Closed)
        );
    }

    #[test]
    fn an_expired_link_refuses_a_new_guest_but_not_one_already_inside() {
        assert_eq!(
            decide_redeem(&open_link(60), None, at(60)),
            Err(Refusal::Expired)
        );
        assert_eq!(
            decide_redeem(&open_link(60), Some(&seen_at(70)), at(75)),
            Ok(Redeem::Rejoin)
        );
    }

    #[test]
    fn a_closed_link_refuses_everyone() {
        let mut link = open_link(60);
        link.closed = true;
        assert_eq!(decide_redeem(&link, None, at(0)), Err(Refusal::Closed));
        assert_eq!(
            decide_redeem(&link, Some(&seen_at(0)), at(1)),
            Err(Refusal::Closed)
        );
    }

    #[test]
    fn only_an_open_session_inside_the_window_may_stay() {
        assert!(guest_may_stay(&open_link(60), &seen_at(0), at(14)));
        assert!(!guest_may_stay(&open_link(60), &seen_at(0), at(16)));
        let mut left = seen_at(0);
        left.closed = true;
        assert!(!guest_may_stay(&open_link(60), &left, at(1)));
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
            "/api/guest/leave",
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
