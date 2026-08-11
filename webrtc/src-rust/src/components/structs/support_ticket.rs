use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

// --- Tech Admin onboarding ---

/// Request body for approve/reject Tech Admin endpoints.
#[derive(Deserialize)]
pub struct ReviewTechAdminRequest {
    pub feedback: Option<String>,
}

/// One row in the Head Tech Admin / Super Admin pending-review queue.
#[derive(Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct PendingTechAdminItem {
    pub user_id: i32,
    pub npub: String,
    pub approval_status: String,
    pub rejection_feedback: Option<String>,
    pub reviewed_at: Option<DateTime<Utc>>,
    pub full_name: Option<String>,
    pub department: Option<String>,
    pub created_at: Option<DateTime<Utc>>,
    pub submission_id: Option<i64>,
    pub submission_status: Option<String>,
    pub id_card_key: Option<String>,
    pub selfie_key: Option<String>,
    /// Set when a Host has deactivated the account: it still exists and keeps its history, but
    /// cannot log in. Distinct from `approval_status = 'rejected'`, which is a verdict on the
    /// original application rather than a revocation of an active account.
    pub deactivated_at: Option<DateTime<Utc>>,
}

/// One row in the roster of already-approved Tech Admins (for the Super Admin's
/// "make Head" picker).
#[derive(Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct TechAdminRosterItem {
    pub user_id: i32,
    pub npub: String,
    pub is_head_tech_admin: bool,
    pub full_name: Option<String>,
    pub department: Option<String>,
    /// See `PendingTechAdminItem::deactivated_at`. A deactivated admin stays on the roster so
    /// they can be reactivated, but must not be offered as a Head handoff target.
    pub deactivated_at: Option<DateTime<Utc>>,
}

// --- Support tickets ---

/// Debian reportbug-style severities, most to least severe.
pub const VALID_SEVERITIES: &[&str] = &[
    "critical", "grave", "serious", "normal", "minor", "wishlist",
];

/// Severities that derive `is_urgent = true` server-side and set the tighter due_date window.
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

/// Escalation urgencies. Closed because the value is interpolated into a GitHub label
/// (`urgency:{}`) sent to a third party *and* stored in a `VARCHAR(20)` column — and because
/// `deliver_escalation` runs before the DB transaction, an over-long value would file the issue
/// and then fail the write, orphaning the issue.
pub const VALID_URGENCIES: &[&str] = &["low", "medium", "high", "critical"];

/// Request payload for filing a new support ticket. Any authenticated role may file one
/// (see `create_ticket`); `reporter_role` is bound from the caller's JWT claims, never
/// accepted here. `is_urgent` is likewise never client-supplied -- it's derived server-side
/// from `severity` so the SLA worker's integrity-relevant flag can't be forged by the client.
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

/// Request payload for resolving a ticket.
#[derive(Deserialize)]
pub struct ResolveTicketRequest {
    pub resolution_notes: Option<String>,
}

/// Request payload for reassigning a ticket to a different Tech Admin.
#[derive(Deserialize)]
pub struct ReassignTicketRequest {
    pub tech_admin_npub: String,
}

/// Request payload for manually rescheduling a ticket's SLA deadline.
///
/// This is the one path where `due_date` is client-supplied — `create_ticket` and
/// `escalate_ticket` both derive it server-side from severity, and deliberately reject it in
/// their bodies. Manual edits come from dragging a ticket on the Tech Admin deadline calendar,
/// are gated by the tab matrix, and are recorded in `audit_logs`.
#[derive(Deserialize)]
pub struct UpdateTicketDueDateRequest {
    pub due_date: DateTime<Utc>,
}

/// Request payload for escalating a ticket to the maintainer team.
#[derive(Deserialize)]
pub struct EscalateTicketRequest {
    pub title: String,
    pub body: String,
    pub urgency: String,
}

/// One complete ticket row, as returned by `create_ticket` and `GET /api/tickets/{id}`.
///
/// The board listing uses [`TicketListItem`] instead — this struct carries the two heavy JSONB
/// payloads (`diagnostic_context`, `attached_logs`), which must not be multiplied across every
/// row of a bucket listing.
#[derive(Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct TicketItem {
    pub id: i64,
    pub title: String,
    pub body: String,
    /// `None` once the reporter's account has been deleted. Migration 022 made this FK
    /// `ON DELETE SET NULL` so the ticket itself survives — deleting an account must not take
    /// other people's open tickets with it. `reporter_role` is denormalised and still tells you
    /// what kind of user filed it.
    pub reporter_user_id: Option<i32>,
    pub reporter_role: String,
    pub is_urgent: bool,
    pub status: String,
    pub assignee_tech_admin_id: Option<i32>,
    pub screenshot_key: Option<String>,
    pub log_text: Option<String>,
    pub resolution_notes: Option<String>,
    pub resolved_at: Option<DateTime<Utc>>,
    pub escalated_at: Option<DateTime<Utc>>,
    pub escalated_by_tech_admin_id: Option<i32>,
    pub escalation_title: Option<String>,
    pub escalation_body: Option<String>,
    pub escalation_urgency: Option<String>,
    pub escalation_delivery_status: Option<String>,
    pub escalation_reference_url: Option<String>,
    pub needs_attention: bool,
    pub severity: String,
    pub due_date: Option<DateTime<Utc>>,
    pub diagnostic_context: Option<serde_json::Value>,
    /// Structured client + server log snapshot (migration 028):
    /// `{ mode, collected_at, client: [...], server: [...] }`.
    ///
    /// `None` for every ticket filed before the revamp and for legacy `log_text`-only
    /// submissions. Free-form and untrusted on the `client` side — narrow it before use.
    pub attached_logs: Option<serde_json::Value>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// One ticket as returned by the board/calendar listing (`GET /api/tickets`).
///
/// Identical to [`TicketItem`] except that the two heavy JSONB payloads are replaced by
/// presence booleans: a bucket with 100 tickets would otherwise ship tens of MB of logs the
/// board never renders. The detail endpoint is what fetches the payloads themselves.
#[derive(Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct TicketListItem {
    pub id: i64,
    pub title: String,
    pub body: String,
    /// See `TicketItem::reporter_user_id`.
    pub reporter_user_id: Option<i32>,
    pub reporter_role: String,
    pub is_urgent: bool,
    pub status: String,
    pub assignee_tech_admin_id: Option<i32>,
    pub screenshot_key: Option<String>,
    pub log_text: Option<String>,
    pub resolution_notes: Option<String>,
    pub resolved_at: Option<DateTime<Utc>>,
    pub escalated_at: Option<DateTime<Utc>>,
    pub escalated_by_tech_admin_id: Option<i32>,
    pub escalation_title: Option<String>,
    pub escalation_body: Option<String>,
    pub escalation_urgency: Option<String>,
    pub escalation_delivery_status: Option<String>,
    pub escalation_reference_url: Option<String>,
    pub needs_attention: bool,
    pub severity: String,
    pub due_date: Option<DateTime<Utc>>,
    /// Whether `diagnostic_context` is populated — the payload itself is detail-only.
    pub has_diagnostic_context: bool,
    /// Whether `attached_logs` is populated, so the card can show a "Logs" chip without
    /// carrying the logs.
    pub has_attached_logs: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// One row in a ticket's escalation audit history.
#[derive(Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct TicketEscalationHistoryItem {
    pub id: i64,
    pub ticket_id: i64,
    /// `None` once the escalating admin's account has been deleted — see
    /// `TicketItem::reporter_user_id`. The append-only history row is kept regardless.
    pub escalated_by_tech_admin_id: Option<i32>,
    pub title: String,
    pub body: String,
    pub urgency: String,
    pub delivery_status: String,
    pub reference_url: Option<String>,
    pub created_at: DateTime<Utc>,
}
