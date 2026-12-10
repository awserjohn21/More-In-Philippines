//! How much each public relay takes from this server: how many events a minute, how large an
//! event, how many tags, and which relays to leave out because they refuse us anyway. Badges and
//! the Host-group roster go to the relays in this order, fastest-taking first, and never faster
//! than each allows. This runs whenever a lawyer's badge or the roster is published; when it is
//! wrong, users report a badge that shows in some apps but not others, or a roster that is
//! missing from a relay.

/// What one relay takes. Numbers come from its NIP-11 document and the relay tests recorded in
/// `docs/lawyers/bulk-lawyer-accounts.md`; rates are kept under what was measured, because
/// noteguard relays IP-ban a sender that keeps hitting the limit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RelayPolicy {
    pub url: &'static str,
    pub priority: u8,
    pub per_minute: u32,
    /// The relay's `max_message_length`: the whole `["EVENT", {...}]` frame, not just the event.
    pub max_message_bytes: usize,
    pub max_tags: usize,
    pub skip: Option<&'static str>,
}

/// strfry's default `maxNumTags`; primal and relay.nostr.net refused a 2,000-member roster with it.
const STRFRY_TAGS: usize = 2_000;

const fn relay(
    url: &'static str,
    priority: u8,
    per_minute: u32,
    max_message_bytes: usize,
    max_tags: usize,
) -> RelayPolicy {
    RelayPolicy {
        url,
        priority,
        per_minute,
        max_message_bytes,
        max_tags,
        skip: None,
    }
}

const fn skipped(url: &'static str, reason: &'static str) -> RelayPolicy {
    RelayPolicy {
        url,
        priority: u8::MAX,
        per_minute: 0,
        max_message_bytes: 0,
        max_tags: 0,
        skip: Some(reason),
    }
}

// Measured from the office address on 2026-12-07 and 2026-12-09 (`bulk-lawyer-accounts.md`).
// Rates sit at or under the fastest pace a relay took without refusing.
const POLICIES: &[RelayPolicy] = &[
    // Took 30/min; took 5,000 members on 12-07 but timed out on them on 12-09.
    relay("wss://relay.snort.social", 1, 30, 262_144, 100_000),
    // Timed out after 1-3 events at 6/min on 12-09, though it took 55/min on 12-07: kept below.
    relay("wss://relay.primal.net", 2, 4, 1_000_000, STRFRY_TAGS),
    // Refuses past 60 events a minute per key; took 30/min.
    relay("wss://relay.nostr.net", 3, 30, 262_144, STRFRY_TAGS),
    // noteguard: ~6 notes a minute per IP, then an IP ban after repeated refusals. Took 5,000
    // members; refused 10,001 tags.
    relay("wss://relay.damus.io", 4, 5, 1_000_000, 10_000),
    relay("wss://nos.lol", 5, 5, 131_072, STRFRY_TAGS),
    relay("wss://nostr.mom", 6, 5, 131_072, STRFRY_TAGS),
    // Took a badge on 12-09 (refused on 12-07 as outside its web of trust); refuses past ~64 KB.
    relay("wss://offchain.pub", 7, 5, 65_536, STRFRY_TAGS),
    skipped(
        "wss://relay.nostrplebs.com",
        "accepts only its own NIP-05 users",
    ),
    skipped(
        "wss://nostr.oxtr.dev",
        "out of disk space (2026-12-07, 2026-12-09)",
    ),
    skipped(
        "wss://nostr-pub.wellorder.net",
        "down (HTTP 503 on 2026-12-07, connection failed on 2026-12-09)",
    ),
    // Not kernel defaults: used only when listed in `HOST_BADGE_RELAYS`.
    // Took a 10,000-member roster and 30/min.
    relay("wss://relay.fountain.fm", 10, 30, 1_000_000, 20_000),
    // Took 5,000 members, timed out on 10,000; rate not measured.
    relay("wss://relay.ditto.pub", 11, 5, 400_000, 10_000),
    relay("wss://relay.nostrcheck.me", 12, 30, 262_144, STRFRY_TAGS),
    relay("wss://nostr.bitcoiner.social", 13, 5, 65_536, STRFRY_TAGS),
    relay("wss://nostr.data.haus", 14, 5, 65_536, STRFRY_TAGS),
    skipped("wss://relay.coinos.io", "blocks kind 30777"),
];

/// For a relay not in the table, such as one from `HOST_BADGE_RELAYS`: slow and small enough
/// for any public relay.
const UNKNOWN: RelayPolicy = relay("", 100, 5, 65_536, 1_000);

/// Room for `["EVENT",` and the closing bracket around the event's JSON.
const FRAME_BYTES: usize = 16;

fn normalize(url: &str) -> String {
    url.trim().trim_end_matches('/').to_ascii_lowercase()
}

pub fn policy_for(url: &str) -> RelayPolicy {
    let key = normalize(url);
    POLICIES
        .iter()
        .find(|p| p.url == key)
        .copied()
        .unwrap_or(UNKNOWN)
}

/// The relays to publish to, in the order to try them: skipped relays left out, then by
/// priority, ties keeping the configured order. URLs stay as configured (readers match exactly).
pub fn publish_order(relays: &[String]) -> Vec<String> {
    let mut kept: Vec<(u8, usize, &String)> = relays
        .iter()
        .enumerate()
        .filter_map(|(i, url)| {
            let p = policy_for(url);
            p.skip.is_none().then_some((p.priority, i, url))
        })
        .collect();
    kept.sort_by_key(|(priority, i, _)| (*priority, *i));
    kept.into_iter().map(|(_, _, url)| url.clone()).collect()
}

pub fn fits(policy: &RelayPolicy, event_bytes: usize, tags: usize) -> bool {
    event_bytes + FRAME_BYTES <= policy.max_message_bytes && tags <= policy.max_tags
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn snort_is_first_in_publish_order() {
        let order = publish_order(&s(&[
            "wss://relay.damus.io",
            "wss://relay.primal.net",
            "wss://relay.snort.social",
        ]));
        assert_eq!(
            order,
            s(&[
                "wss://relay.snort.social",
                "wss://relay.primal.net",
                "wss://relay.damus.io"
            ])
        );
    }

    #[test]
    fn skipped_relays_are_left_out() {
        let order = publish_order(&s(&[
            "wss://relay.coinos.io",
            "wss://own.example",
            "wss://nostr.oxtr.dev/",
            "wss://other.example",
        ]));
        assert_eq!(order, s(&["wss://own.example", "wss://other.example"]));
    }

    #[test]
    fn unknown_relay_gets_conservative_default() {
        let p = policy_for("wss://own.example");
        assert_eq!(p.skip, None);
        assert!(p.per_minute <= 6);
        assert!(p.max_message_bytes <= 65_536);
    }

    #[test]
    fn policy_lookup_ignores_trailing_slash() {
        assert_eq!(policy_for("wss://Relay.Snort.Social/").priority, 1);
    }

    #[test]
    fn roster_fits_by_bytes_and_tags() {
        // About 72 bytes per `p` tag, measured on real rosters.
        let roster = |members: usize| (members * 72 + 200, members + 1);
        let snort = policy_for("wss://relay.snort.social");
        let primal = policy_for("wss://relay.primal.net");
        let damus = policy_for("wss://relay.damus.io");
        let (b, t) = roster(5_000);
        assert!(!fits(&snort, b, t), "timed out on 2026-12-09");
        assert!(!fits(&primal, b, t));
        assert!(fits(&damus, b, t));
        let (b, t) = roster(1_999);
        assert!(fits(&primal, b, t));
        assert!(fits(&snort, b, t));
        let (b, t) = roster(10_000);
        assert!(!fits(&damus, b, t));
        assert!(fits(&policy_for("wss://relay.fountain.fm"), b, t));
    }
}
