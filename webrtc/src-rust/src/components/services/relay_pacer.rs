//! Keeps this server under every relay's write limit, so no relay bans its address. Each relay
//! gets its own allowance of events a minute; one that answers "rate-limited" or "banned" is left
//! alone until it should have forgiven us. This runs whenever a badge or the roster is published;
//! when it fails, badges stop appearing on one relay for an hour or more.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use super::relay_policy::policy_for;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    RateLimited,
    Banned,
    /// Not connected, or no answer in time: retried after a short wait, but still counted.
    Unreachable,
    Other,
}

/// Reads a relay's refusal. Relays word it differently (noteguard's sample config says
/// `rate-limit:`, relay.nostr.net "too many events"), so this matches the words, not only the
/// NIP-01 prefix. A ban is checked first: noteguard's ban message also mentions the rate limit.
pub fn classify(message: &str) -> Refusal {
    let m = message.to_ascii_lowercase();
    if m.contains("banned") {
        Refusal::Banned
    } else if m.contains("rate-limit") || m.contains("rate limit") || m.contains("too many events")
    {
        Refusal::RateLimited
    } else if m.contains("not connected") || m.contains("timeout") || m.contains("timed out") {
        Refusal::Unreachable
    } else {
        Refusal::Other
    }
}

const RATE_LIMITED_COOL_DOWN: Duration = Duration::from_secs(60);
/// noteguard's default `ban_duration_secs`.
const BANNED_COOL_DOWN: Duration = Duration::from_secs(3_600);

/// How long a relay is left alone after this refusal; None = not a request to wait.
pub fn cool_down(refusal: Refusal) -> Option<Duration> {
    match refusal {
        Refusal::Banned => Some(BANNED_COOL_DOWN),
        // Without a wait, every badge tried a dead relay first and sat out its timeout.
        Refusal::RateLimited | Refusal::Unreachable => Some(RATE_LIMITED_COOL_DOWN),
        Refusal::Other => None,
    }
}

struct Bucket {
    tokens: f64,
    at: Instant,
}

pub struct Pacer {
    started: Instant,
    buckets: HashMap<String, Bucket>,
    cooling_until: HashMap<String, Instant>,
    definition_sent: HashSet<String>,
}

fn key(url: &str) -> String {
    url.trim().trim_end_matches('/').to_ascii_lowercase()
}

/// `(burst, refill per second)`. Burst plus a minute of refill equals the policy's per-minute
/// number, so no 60-second window ever holds more: noteguard counts a sliding minute, and a
/// bucket holding a full minute that also refills a full minute let twice through. A burst of
/// two lets a badge and its NIP-58 award leave together.
fn shape(url: &str) -> (f64, f64) {
    let per_minute = policy_for(url).per_minute as f64;
    let burst = if per_minute >= 10.0 {
        2.0
    } else {
        per_minute.min(1.0)
    };
    (burst, (per_minute - burst).max(0.0) / 60.0)
}

impl Pacer {
    /// Every relay starts empty, so a backend restarting in a loop sends nothing extra.
    pub fn new(started: Instant) -> Self {
        Self {
            started,
            buckets: HashMap::new(),
            cooling_until: HashMap::new(),
            definition_sent: HashSet::new(),
        }
    }

    fn tokens(&self, url: &str, now: Instant) -> f64 {
        let (burst, rate) = shape(url);
        let (tokens, at) = match self.buckets.get(&key(url)) {
            Some(b) => (b.tokens, b.at),
            None => (0.0, self.started),
        };
        let elapsed = now.saturating_duration_since(at).as_secs_f64();
        (tokens + elapsed * rate).min(burst)
    }

    fn cooling(&self, url: &str, now: Instant) -> Option<Duration> {
        self.cooling_until
            .get(&key(url))
            .and_then(|until| until.checked_duration_since(now))
            .filter(|d| !d.is_zero())
    }

    /// Takes one event's allowance, or says how long until there is one.
    pub fn try_take(&mut self, url: &str, now: Instant) -> Result<(), Duration> {
        if let Some(wait) = self.cooling(url, now) {
            return Err(wait);
        }
        let (_, rate) = shape(url);
        if rate <= 0.0 {
            return Err(BANNED_COOL_DOWN);
        }
        let tokens = self.tokens(url, now);
        if tokens >= 1.0 {
            self.buckets.insert(
                key(url),
                Bucket {
                    tokens: tokens - 1.0,
                    at: now,
                },
            );
            Ok(())
        } else {
            Err(Duration::from_secs_f64((1.0 - tokens) / rate))
        }
    }

    pub fn refused(&mut self, url: &str, refusal: Refusal, now: Instant) {
        let Some(cool_down) = cool_down(refusal) else {
            return;
        };
        self.cooling_until.insert(key(url), now + cool_down);
        self.buckets.insert(
            key(url),
            Bucket {
                tokens: 0.0,
                at: now,
            },
        );
    }

    pub fn available(&self, url: &str, now: Instant) -> u32 {
        if self.cooling(url, now).is_some() {
            return 0;
        }
        self.tokens(url, now).floor() as u32
    }

    /// The NIP-58 badge definition is the same event for every badge, so each relay needs it once
    /// per process, not once per badge; it is marked only once a relay took it.
    pub fn needs_definition(&self, url: &str) -> bool {
        !self.definition_sent.contains(&key(url))
    }

    pub fn definition_sent(&mut self, url: &str) {
        self.definition_sent.insert(key(url));
    }
}

pub fn pacer() -> &'static Mutex<Pacer> {
    static PACER: OnceLock<Mutex<Pacer>> = OnceLock::new();
    PACER.get_or_init(|| Mutex::new(Pacer::new(Instant::now())))
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAMUS: &str = "wss://relay.damus.io";

    #[test]
    fn never_more_than_per_minute_in_any_minute() {
        // noteguard counts notes per minute per IP; a bucket that holds a full minute and refills
        // at the same rate allows twice that in one window, which is what earns a ban.
        for relay in [
            "wss://relay.damus.io",
            "wss://relay.snort.social",
            "wss://relay.primal.net",
        ] {
            let t0 = Instant::now();
            let mut p = Pacer::new(t0);
            let mut sent: Vec<Instant> = Vec::new();
            for step in 0..6_000 {
                let now = t0 + Duration::from_millis(step * 100);
                if p.try_take(relay, now).is_ok() {
                    sent.push(now);
                }
            }
            let limit = policy_for(relay).per_minute as usize;
            for (i, start) in sent.iter().enumerate() {
                let in_window = sent[i..]
                    .iter()
                    .take_while(|t| t.duration_since(*start) < Duration::from_secs(60))
                    .count();
                assert!(in_window <= limit, "{relay}: {in_window} in a minute");
            }
            // The burst is paid for out of the steady rate: damus sends 4 a minute, snort 28.
            assert!(
                sent.len() >= (limit - 2) * 9,
                "{relay}: still sends at close to its rate"
            );
        }
    }

    #[test]
    fn a_restart_starts_with_nothing_to_send() {
        let t0 = Instant::now();
        let mut p = Pacer::new(t0);
        assert_eq!(p.available(DAMUS, t0), 0);
        assert!(p.try_take(DAMUS, t0).is_err());
        assert!(p.try_take(DAMUS, t0 + Duration::from_secs(16)).is_ok());
    }

    #[test]
    fn rate_limited_cools_down_60s() {
        let t0 = Instant::now();
        let mut p = Pacer::new(t0);
        p.refused("wss://relay.snort.social/", Refusal::RateLimited, t0);
        let wait = p.try_take("wss://relay.snort.social", t0).unwrap_err();
        assert_eq!(wait, Duration::from_secs(60));
        assert_eq!(
            p.available("wss://relay.snort.social", t0 + Duration::from_secs(59)),
            0
        );
        assert!(p
            .try_take("wss://relay.snort.social", t0 + Duration::from_secs(61))
            .is_ok());
    }

    #[test]
    fn banned_cools_down_an_hour() {
        let t0 = Instant::now();
        let mut p = Pacer::new(t0);
        p.refused(DAMUS, Refusal::Banned, t0);
        assert_eq!(
            p.try_take(DAMUS, t0).unwrap_err(),
            Duration::from_secs(3_600)
        );
        assert!(p.try_take(DAMUS, t0 + Duration::from_secs(1_800)).is_err());
        assert!(p.try_take(DAMUS, t0 + Duration::from_secs(3_601)).is_ok());
    }

    #[test]
    fn other_refusal_leaves_the_relay_open() {
        let t0 = Instant::now();
        let mut p = Pacer::new(t0);
        p.refused(DAMUS, Refusal::Other, t0 + Duration::from_secs(20));
        assert!(p.try_take(DAMUS, t0 + Duration::from_secs(20)).is_ok());
    }

    #[test]
    fn unreachable_relay_cools_down_60s() {
        let t0 = Instant::now();
        let mut p = Pacer::new(t0);
        assert_eq!(classify("relay not connected"), Refusal::Unreachable);
        assert_eq!(classify("publish timed out"), Refusal::Unreachable);
        assert_eq!(
            classify("recv message response timeout"),
            Refusal::Unreachable
        );
        p.refused("wss://nos.lol", Refusal::Unreachable, t0);
        assert_eq!(
            p.try_take("wss://nos.lol", t0).unwrap_err(),
            Duration::from_secs(60)
        );
    }

    #[test]
    fn classify_reads_nip01_prefixes() {
        assert_eq!(
            classify("rate-limited: you note too much"),
            Refusal::RateLimited
        );
        assert_eq!(
            classify("rate-limit: you note too much"),
            Refusal::RateLimited
        );
        // noteguard's ban message also mentions rate limits; the ban must win.
        assert_eq!(
            classify("banned: too many rate-limit violations, try again later"),
            Refusal::Banned
        );
        assert_eq!(classify("blocked: not in our web of trust"), Refusal::Other);
        assert_eq!(
            classify("too many events from this key (60/60s)"),
            Refusal::RateLimited
        );
        assert_eq!(classify("invalid: too many tags"), Refusal::Other);
    }

    #[test]
    fn definition_sent_once_per_relay() {
        let mut p = Pacer::new(Instant::now());
        assert!(p.needs_definition("wss://relay.snort.social"));
        assert!(
            p.needs_definition("wss://relay.snort.social"),
            "not sent until marked"
        );
        p.definition_sent("wss://relay.snort.social/");
        assert!(!p.needs_definition("wss://relay.snort.social"));
        assert!(p.needs_definition(DAMUS));
    }
}
