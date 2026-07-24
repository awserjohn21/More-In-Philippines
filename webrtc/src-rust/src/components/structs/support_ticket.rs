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
}

// --- Support tickets ---

/// Debian reportbug-style severities, most to least severe.
pub const VALID_SEVERITIES: &[&str] = &[
    "critical", "grave", "serious", "normal", "minor", "wishlist",
];

/// Severities that derive `is_urgent = true` server-side and set the tighter due_date window.
pub const URGENT_SEVERITIES: &[&str] = &["critical", "grave", "serious"];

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
    pub log_text: Option<String>,
    /// Auto-collected browser/route/app-version/recent-errors payload from the universal
    /// escalation widget. Free-form and untrusted -- size-capped and never logged raw.
    pub diagnostic_context: Option<serde_json::Value>,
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

/// Request payload for escalating a ticket to the maintainer team.
#[derive(Deserialize)]
pub struct EscalateTicketRequest {
    pub title: String,
    pub body: String,
    pub urgency: String,
}

/// One ticket, as returned by list/detail endpoints.
#[derive(Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct TicketItem {
    pub id: i64,
    pub title: String,
    pub body: String,
    pub reporter_user_id: i32,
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
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// One row in a ticket's escalation audit history.
#[derive(Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct TicketEscalationHistoryItem {
    pub id: i64,
    pub ticket_id: i64,
    pub escalated_by_tech_admin_id: i32,
    pub title: String,
    pub body: String,
    pub urgency: String,
    pub delivery_status: String,
    pub reference_url: Option<String>,
    pub created_at: DateTime<Utc>,
}
