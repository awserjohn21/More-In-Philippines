//! Bounded, in-process ring buffer of recent backend log events, captured as a
//! `tracing_subscriber::Layer` alongside the existing stdout formatter.
//!
//! Exists for one caller: `create_ticket` snapshots it so a filed support ticket carries the
//! backend's recent WARN/ERROR lines next to the reporter's browser logs. There is
//! deliberately **no HTTP endpoint** that reads this buffer — the snapshot is taken
//! server-side, so raw server logs are never exposed to a client and can never be spoofed by
//! one.
//!
//! ## Capture level
//!
//! WARN and above by default, tunable via `TICKET_LOG_BUFFER_LEVEL`
//! (`off|error|warn|info|debug|trace`). INFO is deliberately excluded: this codebase logs
//! INFO on hot paths (presence, auth, escalation fallback), so at INFO a 512-entry ring rolls
//! over in seconds under load and the "last 20" would be unrelated request chatter rather
//! than the failure the reporter saw. INFO lines also carry the most PII per unit of
//! diagnostic value (npubs, room IDs, routes). Failures *do* log at `warn!`/`error!` —
//! including `ApiError::error_response`, which logs every DB fault at `error!`.
//!
//! The effective filter is the **intersection** of the global `EnvFilter` (`RUST_LOG`) and
//! this level: with `RUST_LOG=error`, warnings never reach the ring at all.
//!
//! ## Redaction / PII
//!
//! These lines are read by tab-guarded tech admins and forwarded to the (always-private)
//! maintainer escalation repo when a ticket is escalated. Guardrails, in order:
//!
//! 1. WARN+ only (above).
//! 2. Field-name denylist -> `name=[redacted]` (`is_sensitive_field`).
//! 3. Prefix scrubbing of `nsec1…` / `Bearer …` / `eyJ…` (JWT) tokens inside values
//!    (`scrub_value`).
//! 4. Per-entry char cap (`MAX_ENTRY_CHARS`).
//! 5. Per-snapshot entry cap (`MAX_SNAPSHOT_ENTRIES`) and byte cap (`MAX_SNAPSHOT_BYTES`).
//!
//! This catches *structured* secrets, not arbitrary free-text leakage — a WARN line can
//! contain any application data the author put in it. The real mitigation for the escalation
//! path is the private-repo requirement plus the `ESCALATION_INCLUDE_LOGS` kill switch.
//!
//! ## Re-entrancy — read before editing `on_event`
//!
//! Nothing in `on_event` or its helpers may call a `tracing::` macro (that recurses into this
//! layer) or `panic!`/`unwrap`/slice a `str` by byte index (a panic here aborts a request
//! thread from a code path with no error contract). Every fallible step degrades silently:
//! `truncate_chars` cuts on char boundaries, and lock acquisition recovers from poisoning so
//! one panic elsewhere can't permanently disable capture.

use std::collections::VecDeque;
use std::fmt::Write as _;
use std::sync::{Mutex, MutexGuard, OnceLock};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tracing::field::{Field, Visit};
use tracing::level_filters::LevelFilter;
use tracing::{Event, Subscriber};
use tracing_subscriber::layer::{Context, Layer};
use tracing_subscriber::registry::LookupSpan;

use crate::components::structs::support_ticket::LogCaptureMode;

/// Entries retained process-wide. 512 x ~1 KB worst case ~= 512 KB resident — the point is a
/// bounded, allocation-stable footprint, not a complete log history.
pub const RING_CAPACITY: usize = 512;

/// Per-entry character cap. A single `warn!(body = %response_text, ...)` (the GitHub deliverer
/// does exactly this) can be megabytes; this is the primary defence against one line eating
/// the whole ring.
pub const MAX_ENTRY_CHARS: usize = 1_000;

/// Hard ceiling on entries a single snapshot may return, matching the client-side
/// "last 20 entries" window.
pub const MAX_SNAPSHOT_ENTRIES: usize = 20;

/// Serialized-JSON budget for one snapshot, mirroring `MAX_DIAGNOSTIC_CONTEXT_BYTES`.
pub const MAX_SNAPSHOT_BYTES: usize = 16 * 1024;

/// Marker appended to any value this module shortens.
const TRUNCATION_MARKER: &str = "…[truncated]";

/// Replacement for a denylisted field's value.
const REDACTED: &str = "[redacted]";

/// One captured log event. This is the wire shape: it is serialized straight into the
/// `attached_logs.server` array on a support ticket.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LogEntry {
    pub ts: DateTime<Utc>,
    /// "ERROR" | "WARN" | "INFO" | "DEBUG" | "TRACE".
    pub level: String,
    pub target: String,
    /// The event's `message` field followed by ` key=value` for its remaining fields, already
    /// redacted and truncated.
    pub message: String,
}

// ---------------------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------------------

/// `Mutex`, not `RwLock`: `on_event` is the only frequent path (reads happen once per filed
/// ticket), so reader concurrency buys nothing and would cost more per write.
///
/// A process-global, not `app_data`: the layer is installed by `init_logging()` before the
/// `App` factory closure exists, and events originate off the actix worker threads
/// (`ticket_sla_worker`, the sqlx pool, actor contexts).
static RING: OnceLock<Mutex<VecDeque<LogEntry>>> = OnceLock::new();

fn ring() -> &'static Mutex<VecDeque<LogEntry>> {
    RING.get_or_init(|| Mutex::new(VecDeque::with_capacity(RING_CAPACITY)))
}

/// Logging must never poison itself: a panic while holding this lock would otherwise turn
/// every subsequent `on_event` into a silent no-op for the life of the process.
fn lock_ring() -> MutexGuard<'static, VecDeque<LogEntry>> {
    ring().lock().unwrap_or_else(|e| e.into_inner())
}

// ---------------------------------------------------------------------------------------
// Pure core (unit-tested directly — no global state involved)
// ---------------------------------------------------------------------------------------

/// Appends, evicting the oldest entry once at capacity.
pub(crate) fn push_entry(buf: &mut VecDeque<LogEntry>, entry: LogEntry) {
    while buf.len() >= RING_CAPACITY {
        buf.pop_front();
    }
    buf.push_back(entry);
}

/// The most recent `n` entries, oldest-first.
pub(crate) fn last_n(buf: &VecDeque<LogEntry>, n: usize) -> Vec<LogEntry> {
    let skip = buf.len().saturating_sub(n);
    buf.iter().skip(skip).cloned().collect()
}

/// The single most recent `ERROR`, or empty if the buffer holds none.
///
/// Deliberately does **not** fall back to the newest WARN: labelling a warning as "the latest
/// error" would mislead whoever reads the ticket. An empty `server` array is itself
/// informative ("nothing failed server-side").
pub(crate) fn latest_error(buf: &VecDeque<LogEntry>) -> Vec<LogEntry> {
    buf.iter()
        .rev()
        .find(|e| e.level.eq_ignore_ascii_case("ERROR"))
        .cloned()
        .into_iter()
        .collect()
}

/// Drops oldest entries until the serialized payload fits `budget`, so the most recent lines
/// always survive. A single entry over budget on its own is still returned — the per-entry
/// cap already bounds it, and returning nothing would be worse.
pub(crate) fn cap_total_bytes(mut entries: Vec<LogEntry>, budget: usize) -> Vec<LogEntry> {
    while entries.len() > 1 && serialized_len(&entries) > budget {
        entries.remove(0);
    }
    entries
}

fn serialized_len(entries: &[LogEntry]) -> usize {
    serde_json::to_string(entries).map(|s| s.len()).unwrap_or(0)
}

/// Truncates to at most `max` characters, cutting on a char boundary. A naive `&s[..max]`
/// panics on multi-byte UTF-8 — and this runs inside a tracing layer, where a panic has no
/// error contract.
pub(crate) fn truncate_chars(s: &str, max: usize) -> String {
    match s.char_indices().nth(max) {
        None => s.to_string(),
        Some((idx, _)) => {
            let mut out = String::with_capacity(idx + TRUNCATION_MARKER.len());
            out.push_str(&s[..idx]);
            out.push_str(TRUNCATION_MARKER);
            out
        }
    }
}

/// Field names whose values are replaced wholesale. Substring match, case-insensitive, so
/// `Authorization`, `auth_token` and `refresh_token` all hit.
pub(crate) fn is_sensitive_field(name: &str) -> bool {
    const DENY: &[&str] = &[
        "token",
        "authorization",
        "bearer",
        "password",
        "secret",
        "nsec",
        "privkey",
        "private_key",
        "jwt",
        "api_key",
        "apikey",
        "chat_key",
        "signature",
        "challenge",
    ];
    let lower = name.to_ascii_lowercase();
    DENY.iter().any(|d| lower.contains(d))
}

/// Replaces whitespace-delimited tokens that *look* like credentials, whatever field they
/// arrived in. Prefix matching only — no regex crate, and no false positives on hex hashes.
pub(crate) fn scrub_value(value: &str) -> String {
    const PREFIXES: &[&str] = &["nsec1", "Bearer", "bearer", "eyJ"];

    if !PREFIXES.iter().any(|p| value.contains(p)) {
        return value.to_string();
    }

    let mut out = String::with_capacity(value.len());
    let mut redact_next = false;

    for (i, token) in value.split_whitespace().enumerate() {
        if i > 0 {
            out.push(' ');
        }

        // "Bearer <token>" — the credential is the *following* token.
        if redact_next {
            redact_next = false;
            out.push_str(REDACTED);
            continue;
        }

        let bare = token.trim_matches(|c: char| !c.is_ascii_alphanumeric());

        if bare.eq_ignore_ascii_case("bearer") {
            redact_next = true;
            out.push_str(token);
            continue;
        }

        // `contains`, not `starts_with`: a JWT or nsec routinely shows up mid-token in
        // formatted output (e.g. "token=eyJ...", "key=nsec1..."), not just as a bare word.
        if bare.contains("nsec1") || bare.contains("eyJ") {
            out.push_str(REDACTED);
            continue;
        }

        out.push_str(token);
    }

    out
}

// ---------------------------------------------------------------------------------------
// Field capture
// ---------------------------------------------------------------------------------------

/// `Visit`'s other `record_*` methods default to forwarding into `record_debug`, so
/// implementing `record_debug` plus `record_str` covers every field type. The `record_str`
/// override exists only to drop `Debug`'s surrounding quotes on the common string case.
#[derive(Default)]
struct EventVisitor {
    message: String,
    fields: String,
}

impl EventVisitor {
    fn push(&mut self, name: &str, value: &str) {
        if is_sensitive_field(name) {
            if name == "message" {
                self.message.push_str(REDACTED);
            } else {
                let _ = write!(self.fields, " {}={}", name, REDACTED);
            }
            return;
        }

        let scrubbed = scrub_value(value);
        if name == "message" {
            self.message.push_str(&scrubbed);
        } else {
            let _ = write!(self.fields, " {}={}", name, scrubbed);
        }
    }

    fn into_message(self) -> String {
        let mut message = self.message;
        message.push_str(&self.fields);
        message
    }
}

impl Visit for EventVisitor {
    fn record_str(&mut self, field: &Field, value: &str) {
        self.push(field.name(), value);
    }

    fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
        self.push(field.name(), &format!("{:?}", value));
    }
}

// ---------------------------------------------------------------------------------------
// The layer
// ---------------------------------------------------------------------------------------

/// Captures events into [`RING`]. Never writes to stdout and never emits events of its own.
pub struct RingBufferLayer;

impl<S> Layer<S> for RingBufferLayer
where
    S: Subscriber + for<'a> LookupSpan<'a>,
{
    fn on_event(&self, event: &Event<'_>, _ctx: Context<'_, S>) {
        let metadata = event.metadata();

        let mut visitor = EventVisitor::default();
        event.record(&mut visitor);

        let entry = LogEntry {
            ts: Utc::now(),
            level: metadata.level().to_string(),
            target: metadata.target().to_string(),
            message: truncate_chars(&visitor.into_message(), MAX_ENTRY_CHARS),
        };

        push_entry(&mut lock_ring(), entry);
    }
}

/// `TICKET_LOG_BUFFER_LEVEL` = `off|error|warn|info|debug|trace`, default `warn`. Parsed once
/// at init, never per-event.
fn capture_level() -> LevelFilter {
    match std::env::var("TICKET_LOG_BUFFER_LEVEL")
        .unwrap_or_else(|_| "warn".to_string())
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "off" | "none" => LevelFilter::OFF,
        "error" => LevelFilter::ERROR,
        "info" => LevelFilter::INFO,
        "debug" => LevelFilter::DEBUG,
        "trace" => LevelFilter::TRACE,
        // Anything unrecognized falls back to the conservative default rather than failing
        // startup — a typo in an optional tunable must not take the backend down.
        _ => LevelFilter::WARN,
    }
}

/// The filtered layer to hand to `tracing_subscriber::registry()`.
pub fn layer<S>() -> impl Layer<S>
where
    S: Subscriber + for<'a> LookupSpan<'a>,
{
    RingBufferLayer.with_filter(capture_level())
}

// ---------------------------------------------------------------------------------------
// Read API
// ---------------------------------------------------------------------------------------

/// The most recent `n` entries (clamped to [`MAX_SNAPSHOT_ENTRIES`]), oldest-first, trimmed
/// from the front until the payload fits [`MAX_SNAPSHOT_BYTES`].
pub fn snapshot_last_n(n: usize) -> Vec<LogEntry> {
    let entries = last_n(&lock_ring(), n.min(MAX_SNAPSHOT_ENTRIES));
    cap_total_bytes(entries, MAX_SNAPSHOT_BYTES)
}

/// The single most recent `ERROR`, or an empty vec if none was captured.
pub fn snapshot_latest_error() -> Vec<LogEntry> {
    cap_total_bytes(latest_error(&lock_ring()), MAX_SNAPSHOT_BYTES)
}

/// Snapshot matching the collection mode the reporter chose in the escalation widget.
pub fn snapshot_for_mode(mode: LogCaptureMode) -> Vec<LogEntry> {
    match mode {
        LogCaptureMode::LatestError => snapshot_latest_error(),
        LogCaptureMode::Last20 => snapshot_last_n(mode.entry_limit()),
    }
}

/// Test-only: empties the ring so tests don't see each other's events.
#[cfg(test)]
pub fn clear() {
    lock_ring().clear();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(level: &str, message: &str) -> LogEntry {
        LogEntry {
            ts: Utc::now(),
            level: level.to_string(),
            target: "test".to_string(),
            message: message.to_string(),
        }
    }

    #[test]
    fn push_entry_evicts_oldest_at_capacity() {
        let mut buf = VecDeque::new();
        for i in 0..(RING_CAPACITY + 10) {
            push_entry(&mut buf, entry("WARN", &format!("event {}", i)));
        }

        assert_eq!(buf.len(), RING_CAPACITY);
        assert_eq!(buf.front().unwrap().message, "event 10");
        assert_eq!(
            buf.back().unwrap().message,
            format!("event {}", RING_CAPACITY + 9)
        );
    }

    #[test]
    fn last_n_returns_newest_in_chronological_order() {
        let mut buf = VecDeque::new();
        for i in 0..30 {
            push_entry(&mut buf, entry("WARN", &format!("event {}", i)));
        }

        let got = last_n(&buf, 3);
        let messages: Vec<&str> = got.iter().map(|e| e.message.as_str()).collect();
        assert_eq!(messages, vec!["event 27", "event 28", "event 29"]);
    }

    #[test]
    fn last_n_on_short_buffer_returns_everything() {
        let mut buf = VecDeque::new();
        push_entry(&mut buf, entry("WARN", "only"));

        assert_eq!(last_n(&buf, 20).len(), 1);
        assert!(last_n(&VecDeque::new(), 20).is_empty());
    }

    #[test]
    fn latest_error_picks_the_newest_error_only() {
        let mut buf = VecDeque::new();
        push_entry(&mut buf, entry("ERROR", "first failure"));
        push_entry(&mut buf, entry("WARN", "a warning"));
        push_entry(&mut buf, entry("ERROR", "second failure"));
        push_entry(&mut buf, entry("WARN", "later warning"));

        let got = latest_error(&buf);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].message, "second failure");
    }

    #[test]
    fn latest_error_is_empty_when_only_warnings_were_captured() {
        let mut buf = VecDeque::new();
        push_entry(&mut buf, entry("WARN", "just a warning"));

        assert!(latest_error(&buf).is_empty());
    }

    #[test]
    fn truncate_chars_is_char_boundary_safe_on_multibyte_input() {
        let input = "日本語".repeat(500);
        let out = truncate_chars(&input, MAX_ENTRY_CHARS);

        assert!(out.ends_with(TRUNCATION_MARKER));
        // Char count, not byte length — the whole point of the helper.
        assert_eq!(
            out.chars().count(),
            MAX_ENTRY_CHARS + TRUNCATION_MARKER.chars().count()
        );
    }

    #[test]
    fn truncate_chars_leaves_short_input_untouched() {
        assert_eq!(truncate_chars("short", MAX_ENTRY_CHARS), "short");
    }

    #[test]
    fn cap_total_bytes_drops_oldest_first() {
        let entries: Vec<LogEntry> = (0..20)
            .map(|i| entry("WARN", &format!("{} {}", i, "x".repeat(900))))
            .collect();

        let capped = cap_total_bytes(entries, 4_096);

        assert!(serialized_len(&capped) <= 4_096);
        assert!(!capped.is_empty());
        // The newest entry survives.
        assert!(capped.last().unwrap().message.starts_with("19 "));
    }

    #[test]
    fn cap_total_bytes_keeps_one_entry_even_when_over_budget() {
        let entries = vec![entry("ERROR", &"x".repeat(5_000))];
        assert_eq!(cap_total_bytes(entries, 10).len(), 1);
    }

    #[test]
    fn sensitive_field_names_are_detected_case_insensitively() {
        for name in [
            "Authorization",
            "api_key",
            "refresh_token",
            "NSEC",
            "chat_key",
            "signature",
        ] {
            assert!(is_sensitive_field(name), "{} should be denylisted", name);
        }

        for name in ["message", "ticket_id", "user_id", "status"] {
            assert!(!is_sensitive_field(name), "{} should pass", name);
        }
    }

    #[test]
    fn scrub_value_redacts_credential_shaped_tokens() {
        let nsec = format!("nsec1{}", "q".repeat(50));
        let scrubbed = scrub_value(&format!("login failed for {} tail", nsec));
        assert!(!scrubbed.contains(&nsec));
        assert!(scrubbed.contains(REDACTED));
        assert!(scrubbed.contains("tail"));

        let bearer = scrub_value("header Bearer abc123def456 rest");
        assert!(!bearer.contains("abc123def456"));
        assert!(bearer.contains("Bearer [redacted]"));
        assert!(bearer.contains("rest"));

        let jwt = scrub_value("token=eyJhbGciOiJIUzI1NiJ9.payload.sig");
        assert!(jwt.contains(REDACTED));
    }

    #[test]
    fn scrub_value_leaves_ordinary_text_untouched() {
        let plain = "database error while claiming ticket 42";
        assert_eq!(scrub_value(plain), plain);
    }

    #[test]
    fn event_visitor_redacts_denylisted_fields_and_appends_the_rest() {
        // Exercised through the public shape rather than a live subscriber: build the visitor
        // directly so the test needs no global state.
        let mut visitor = EventVisitor::default();
        visitor.push("message", "claim failed");
        visitor.push("ticket_id", "42");
        visitor.push("authorization", "Bearer supersecret");

        let message = visitor.into_message();
        assert!(message.starts_with("claim failed"));
        assert!(message.contains("ticket_id=42"));
        assert!(message.contains("authorization=[redacted]"));
        assert!(!message.contains("supersecret"));
    }

    /// Guards every test below that touches the process-global `RING` -- Rust runs tests in
    /// parallel threads within one process, and a *local* `static` inside each test function
    /// would be a distinct lock per function, not shared, so it wouldn't actually serialize
    /// anything against its sibling tests.
    static GLOBAL_RING_TEST_LOCK: Mutex<()> = Mutex::new(());

    #[test]
    fn snapshot_helpers_read_the_global_ring() {
        let _guard = GLOBAL_RING_TEST_LOCK
            .lock()
            .unwrap_or_else(|e| e.into_inner());

        clear();
        {
            let mut buf = lock_ring();
            push_entry(&mut buf, entry("WARN", "warned"));
            push_entry(&mut buf, entry("ERROR", "boom"));
        }

        let last = snapshot_last_n(20);
        assert_eq!(last.len(), 2);
        assert_eq!(last[1].message, "boom");

        let latest = snapshot_latest_error();
        assert_eq!(latest.len(), 1);
        assert_eq!(latest[0].message, "boom");

        assert_eq!(
            snapshot_for_mode(LogCaptureMode::LatestError).len(),
            1,
            "latest_error mode returns exactly the newest ERROR"
        );
        assert_eq!(snapshot_for_mode(LogCaptureMode::Last20).len(), 2);

        clear();
        assert!(snapshot_last_n(20).is_empty());
    }

    #[test]
    fn snapshot_last_n_is_clamped_to_the_snapshot_cap() {
        let _guard = GLOBAL_RING_TEST_LOCK
            .lock()
            .unwrap_or_else(|e| e.into_inner());

        clear();
        {
            let mut buf = lock_ring();
            for i in 0..100 {
                push_entry(&mut buf, entry("WARN", &format!("event {}", i)));
            }
        }

        assert_eq!(snapshot_last_n(1_000).len(), MAX_SNAPSHOT_ENTRIES);
        clear();
    }
}
