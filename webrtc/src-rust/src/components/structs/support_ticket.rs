use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

// --- Support tickets ---

/// Debian reportbug-style severities, most to least severe.
pub const VALID_SEVERITIES: &[&str] = &[
    "critical", "grave", "serious", "normal", "minor", "wishlist",
];

/// Severities that derive `is_urgent = true` server-side. Kept as a useful audit/label input
/// even though there is no more in-platform SLA worker reading it.
pub const URGENT_SEVERITIES: &[&str] = &["critical", "grave", "serious"];

/// The two log-collection modes the escalation widget offers. Applies to *both* halves of the
/// `attached_logs` payload: the reporter's browser buffer and the server-side ring snapshot.
pub const VALID_LOG_CAPTURE_MODES: &[&str] = &["latest_error", "last_20"];

/// Which slice of logs to attach to a ticket. See `VALID_LOG_CAPTURE_MODES`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LogCaptureMode {
    /// Only the most recent error, per side. Smallest useful payload.
    LatestError,
    /// The most recent 20 entries, per side.
    Last20,
}

impl LogCaptureMode {
    pub fn as_str(self) -> &'static str {
        match self {
            LogCaptureMode::LatestError => "latest_error",
            LogCaptureMode::Last20 => "last_20",
        }
    }

    /// Entries this mode may carry, per side.
    pub fn entry_limit(self) -> usize {
        match self {
            LogCaptureMode::LatestError => 1,
            LogCaptureMode::Last20 => 20,
        }
    }
}

/// One browser-side log line, as sent by the escalation widget.
///
/// Fully untrusted: the client controls every field, including `ts` (its own clock, potentially
/// hours skewed from the server's) and `level`. Kept as opaque size-capped strings — never
/// parsed, never used for control flow.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClientLogEntry {
    pub ts: Option<String>,
    pub level: Option<String>,
    pub message: String,
    /// "console" | "window.onerror" | "unhandledrejection" | ... — an advisory label only.
    pub source: Option<String>,
}

/// Request payload for filing a new support ticket. Any authenticated role may file one
/// (see `create_ticket`); `reporter_role` is bound from the caller's JWT claims, never
/// accepted here. `is_urgent` is likewise never client-supplied -- it's derived server-side
/// from `severity`.
#[derive(Deserialize)]
pub struct CreateTicketRequest {
    pub title: String,
    pub body: String,
    pub severity: Option<String>,
    pub screenshot_key: Option<String>,
    /// Legacy free-text pasted log blob. Superseded by `client_logs` + the server-side ring
    /// snapshot (see `log_capture_mode`); still accepted so pre-revamp callers keep working.
    pub log_text: Option<String>,
    /// Auto-collected browser/route/app-version payload from the universal escalation widget.
    /// Free-form and untrusted -- size-capped and never logged raw.
    pub diagnostic_context: Option<serde_json::Value>,
    /// Which collection mode the reporter chose. Deliberately a `String` rather than an enum so
    /// a bad value yields a descriptive 400 from `validate_log_capture_mode` instead of actix's
    /// generic `INVALID_JSON` deserialize error.
    ///
    /// A body mentioning neither this nor `client_logs` is treated as a legacy submission: no
    /// server snapshot is taken and `attached_logs` is left NULL.
    pub log_capture_mode: Option<String>,
    /// The reporter's browser log lines. The matching *server* lines are never sent by the
    /// client — `create_ticket` snapshots them itself from `services::log_ring_buffer`.
    pub client_logs: Option<Vec<ClientLogEntry>>,
}

/// One ticket row, as returned by `create_ticket`. Kept for audit/traceability (issue #272)
/// even though there is no more in-platform ticket board -- GitHub is where the ticket is
/// actually worked. `github_issue_url`/`github_delivery_status` let the caller know whether
/// (and where) the outbox worker has filed it yet.
#[derive(Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct TicketItem {
    pub id: i64,
    pub title: String,
    pub body: String,
    /// `None` once the reporter's account has been deleted. Migration 022 made this FK
    /// `ON DELETE SET NULL` so the ticket itself survives — deleting an account must not lose
    /// the audit record. `reporter_role` is denormalised and still tells you what kind of user
    /// filed it.
    pub reporter_user_id: Option<i32>,
    pub reporter_role: String,
    pub is_urgent: bool,
    pub severity: String,
    pub screenshot_key: Option<String>,
    pub log_text: Option<String>,
    pub diagnostic_context: Option<serde_json::Value>,
    /// Structured client + server log snapshot (migration 029):
    /// `{ mode, collected_at, client: [...], server: [...] }`.
    ///
    /// `None` for every ticket filed before the revamp and for legacy `log_text`-only
    /// submissions. Free-form and untrusted on the `client` side — narrow it before use.
    pub attached_logs: Option<serde_json::Value>,
    /// Set once the background outbox worker has filed this ticket as a GitHub issue.
    pub github_issue_url: Option<String>,
    /// One of "pending" | "in_flight" | "delivered" | "failed" | "abandoned" | "skipped".
    pub github_delivery_status: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}