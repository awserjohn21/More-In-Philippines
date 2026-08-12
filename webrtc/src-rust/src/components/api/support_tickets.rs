//! Support ticket handlers: filing (lawyer/super_admin), the tech-admin board
//! (claim/unclaim/resolve/reassign), and escalation to the maintainer team.

use actix_web::{web, HttpRequest, HttpResponse, Responder};
use chrono::Utc;
use sqlx::PgPool;
use tracing::error;

use crate::components::api::tech_admin_onboarding::require_head_tech_admin;
use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::authentication::tab_guard::{require_any_tab_access, require_tab_access};
use crate::components::errors::ApiError;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::escalation_deliverer::{deliver_escalation, EscalationContext};
use crate::components::services::log_ring_buffer;
use crate::components::structs::support_ticket::{
    ClientLogEntry, CreateTicketRequest, EscalateTicketRequest, LogCaptureMode,
    ReassignTicketRequest, ResolveTicketRequest, TicketEscalationHistoryItem, TicketItem,
    TicketListItem, UpdateTicketDueDateRequest, URGENT_SEVERITIES, VALID_LOG_CAPTURE_MODES,
    VALID_SEVERITIES, VALID_URGENCIES,
};
use crate::components::structs::tab_permissions::{TAB_TECHADMIN_CALENDAR, TAB_TICKETS};

/// Server-side caps, re-checked regardless of what the client already enforced.
const MAX_LOG_TEXT_BYTES: usize = 10_000;
const MAX_SCREENSHOT_BYTES: usize = 3 * 1024 * 1024; // ~3 MB, consistent with the image/PDF-only V0 attachment scope.
/// `diagnostic_context` is free-form JSONB from any authenticated caller -- capped to
/// prevent a JSONB-bloat DoS via the universal escalation widget.
const MAX_DIAGNOSTIC_CONTEXT_BYTES: usize = 16 * 1024;
/// Absolute cap on client-sent log entries, independent of the declared mode -- a
/// `latest_error` label must not be usable to smuggle an unbounded array past the
/// mode-relative trim.
const MAX_CLIENT_LOG_ENTRIES: usize = 20;
/// Serialized cap on the client half of `attached_logs`.
const MAX_CLIENT_LOG_BYTES: usize = 32 * 1024;
/// Per-entry cap, matching `log_ring_buffer::MAX_ENTRY_CHARS` so both halves read alike.
const MAX_CLIENT_LOG_MESSAGE_CHARS: usize = 1_000;
/// Appended to any client log message this module shortens.
const CLIENT_LOG_TRUNCATION_MARKER: &str = "…[truncated]";
/// Maximum escalation title length. GitHub rejects issue titles longer than this.
const MAX_ESCALATION_TITLE_CHARS: usize = 256;

fn default_urgent_age_secs() -> i64 {
    std::env::var("SLA_URGENT_AGE_SECS")
        .ok()
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(14_400) // 4h, matching ticket_sla_worker's default so the calendar and
                           // SLA-flag thresholds agree.
}

/// Validates `severity` against the fixed Debian-style set, defaulting to `"normal"` when
/// omitted. Rejects anything else outright (ASVS V5) rather than silently coercing it.
fn validate_severity(severity: &Option<String>) -> Result<String, ApiError> {
    match severity {
        None => Ok("normal".to_string()),
        Some(s) if VALID_SEVERITIES.contains(&s.as_str()) => Ok(s.clone()),
        Some(_) => Err(ApiError::BadRequest(
            "severity must be one of: critical, grave, serious, normal, minor, wishlist".into(),
        )),
    }
}

fn validate_diagnostic_context(ctx: &Option<serde_json::Value>) -> Result<(), ApiError> {
    match ctx {
        Some(value) => {
            let size = serde_json::to_vec(value).map(|b| b.len()).unwrap_or(0);
            if size > MAX_DIAGNOSTIC_CONTEXT_BYTES {
                return Err(ApiError::BadRequest(
                    "diagnostic_context exceeds the size limit".into(),
                ));
            }
            Ok(())
        }
        None => Ok(()),
    }
}

fn dashboard_ticket_url(ticket_id: i64) -> String {
    let base = std::env::var("VITE_API_URL_TECH_ADMIN_DASHBOARD_BASE")
        .unwrap_or_else(|_| "https://localhost:5173/techadmin/tickets".to_string());
    format!("{}/{}", base, ticket_id)
}

/// Rejects anything that doesn't decode as a reasonably-sized `data:image/...;base64,...`
/// payload — client-side checks are advisory only, never trusted at face value.
fn validate_screenshot(screenshot_key: &Option<String>) -> Result<(), ApiError> {
    let Some(key) = screenshot_key else {
        return Ok(());
    };
    if !key.starts_with("data:image/") || !key.contains(";base64,") {
        return Err(ApiError::BadRequest(
            "screenshot_key must be a base64 image data URL".into(),
        ));
    }
    let b64_part = key.split(";base64,").nth(1).unwrap_or("");
    use base64::{engine::general_purpose, Engine as _};
    match general_purpose::STANDARD.decode(b64_part) {
        Ok(bytes) if bytes.len() <= MAX_SCREENSHOT_BYTES => Ok(()),
        Ok(_) => Err(ApiError::BadRequest(
            "screenshot exceeds the size limit".into(),
        )),
        Err(_) => Err(ApiError::BadRequest(
            "screenshot_key is not valid base64".into(),
        )),
    }
}

/// Byte-length cap, not JS `.length` — a client-side character-count cap and a server-side
/// byte cap aren't the same number once multi-byte UTF-8 is involved.
fn validate_log_text(log_text: &Option<String>) -> Result<(), ApiError> {
    match log_text {
        Some(text) if text.len() > MAX_LOG_TEXT_BYTES => Err(ApiError::BadRequest(
            "log_text exceeds the size limit".into(),
        )),
        _ => Ok(()),
    }
}

/// Validates the reporter's chosen log-collection mode, defaulting to the smallest payload
/// (`latest_error`) when logs are attached without naming one explicitly.
fn validate_log_capture_mode(mode: &Option<String>) -> Result<LogCaptureMode, ApiError> {
    match mode.as_deref() {
        None => Ok(LogCaptureMode::LatestError),
        Some("latest_error") => Ok(LogCaptureMode::LatestError),
        Some("last_20") => Ok(LogCaptureMode::Last20),
        Some(_) => Err(ApiError::BadRequest(format!(
            "log_capture_mode must be one of: {}",
            VALID_LOG_CAPTURE_MODES.join(", ")
        ))),
    }
}

/// Truncates a client-supplied log message to a char-boundary-safe cap. Mirrors
/// `log_ring_buffer::truncate_chars` but stays local to this module — the two sides are
/// validated independently and needn't share code to agree on behaviour.
fn truncate_client_log_message(s: &str, max: usize) -> String {
    match s.char_indices().nth(max) {
        None => s.to_string(),
        Some((idx, _)) => format!("{}{}", &s[..idx], CLIENT_LOG_TRUNCATION_MARKER),
    }
}

/// Rejects an oversized submission outright (a clear 400 beats silently discarding a
/// reporter's evidence), then trims each surviving message to a char-boundary-safe cap and
/// keeps only the newest `mode.entry_limit()` entries.
fn sanitize_client_logs(
    entries: Vec<ClientLogEntry>,
    mode: LogCaptureMode,
) -> Result<Vec<ClientLogEntry>, ApiError> {
    if entries.len() > MAX_CLIENT_LOG_ENTRIES {
        return Err(ApiError::BadRequest(format!(
            "client_logs exceeds {} entries",
            MAX_CLIENT_LOG_ENTRIES
        )));
    }

    let truncated: Vec<ClientLogEntry> = entries
        .into_iter()
        .map(|mut e| {
            e.message = truncate_client_log_message(&e.message, MAX_CLIENT_LOG_MESSAGE_CHARS);
            e
        })
        .collect();

    let size = serde_json::to_vec(&truncated).map(|b| b.len()).unwrap_or(0);
    if size > MAX_CLIENT_LOG_BYTES {
        return Err(ApiError::BadRequest(
            "client_logs exceeds the size limit".into(),
        ));
    }

    // Keep the newest entries for the chosen mode (entries arrive oldest-first from the
    // client buffer, same convention as the server ring).
    let limit = mode.entry_limit();
    let skip = truncated.len().saturating_sub(limit);
    Ok(truncated.into_iter().skip(skip).collect())
}

/// Validates an escalation request before it ever reaches the DB or GitHub. `urgency` is
/// interpolated into a GitHub label sent to a third party and stored in a `VARCHAR(20)`
/// column — `deliver_escalation` runs before the DB transaction, so an invalid value caught
/// only at the UPDATE would file the GitHub issue and then roll back the escalation, orphaning
/// the issue. Catching it here avoids that entirely.
fn validate_escalation_request(body: &EscalateTicketRequest) -> Result<(), ApiError> {
    if !VALID_URGENCIES.contains(&body.urgency.as_str()) {
        return Err(ApiError::BadRequest(format!(
            "urgency must be one of: {}",
            VALID_URGENCIES.join(", ")
        )));
    }
    if body.title.trim().is_empty() {
        return Err(ApiError::BadRequest(
            "escalation title must not be empty".into(),
        ));
    }
    if body.title.chars().count() > MAX_ESCALATION_TITLE_CHARS {
        return Err(ApiError::BadRequest(format!(
            "escalation title exceeds {} characters",
            MAX_ESCALATION_TITLE_CHARS
        )));
    }
    if body.body.trim().is_empty() {
        return Err(ApiError::BadRequest(
            "escalation body must not be empty".into(),
        ));
    }
    Ok(())
}

/// Full ticket row, used by `create_ticket` + `get_ticket`. Includes the two heavy JSONB
/// payloads — see `TICKET_LIST_COLUMNS` for the lean board/calendar listing variant.
const TICKET_COLUMNS: &str = "id, title, body, reporter_user_id, reporter_role, is_urgent, status,
    assignee_tech_admin_id, screenshot_key, log_text, resolution_notes, resolved_at,
    escalated_at, escalated_by_tech_admin_id, escalation_title, escalation_body,
    escalation_urgency, escalation_delivery_status, escalation_reference_url,
    needs_attention, severity, due_date, diagnostic_context, attached_logs, created_at, updated_at";

/// Board/calendar listing columns. Deliberately omits `diagnostic_context` and `attached_logs`
/// themselves — appending either to every row of a bucket listing could put tens of MB on the
/// wire — and exposes presence flags instead. `log_text` is kept: `TechAdminDashboard.tsx`
/// still renders it inline from the list response.
const TICKET_LIST_COLUMNS: &str =
    "id, title, body, reporter_user_id, reporter_role, is_urgent, status,
    assignee_tech_admin_id, screenshot_key, log_text, resolution_notes, resolved_at,
    escalated_at, escalated_by_tech_admin_id, escalation_title, escalation_body,
    escalation_urgency, escalation_delivery_status, escalation_reference_url,
    needs_attention, severity, due_date,
    (diagnostic_context IS NOT NULL) AS has_diagnostic_context,
    (attached_logs IS NOT NULL) AS has_attached_logs,
    created_at, updated_at";

/// POST /api/tickets — file a new ticket. Any authenticated role may call this (universal
/// escalation, Debian reportbug-style, widened by `014_universal_escalation.sql`) — still
/// behind `bearer_auth_middleware`, so anonymous callers are rejected upstream. Deliberately
/// NOT gated by the tab authorization matrix: client and lawyer aren't in that matrix at all,
/// and the globally-mounted `EscalationWidget` posts here for every logged-in role, so a
/// matrix gate would 403 the majority of callers. `reporter_role` is bound from `claims.role`,
/// never the body. `is_urgent` and `due_date` are derived server-side from `severity`, never
/// accepted from the client. The per-IP Governor on this scope (main.rs) is what makes opening
/// this up to every role safe from a flood-filing standpoint.
pub async fn create_ticket(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    body: web::Json<CreateTicketRequest>,
) -> Result<HttpResponse, ApiError> {
    let claims = check_auth_bearer(&req)?;

    let severity = validate_severity(&body.severity)?;
    validate_screenshot(&body.screenshot_key)?;
    validate_log_text(&body.log_text)?;
    validate_diagnostic_context(&body.diagnostic_context)?;

    // Backward compatibility: a request mentioning neither field is a legacy caller
    // (pre-revamp client) — take no server snapshot and leave attached_logs NULL. The revamp
    // must be strictly opt-in for existing POST bodies.
    let attached_logs: Option<serde_json::Value> = match (&body.log_capture_mode, &body.client_logs)
    {
        (None, None) => None,
        _ => {
            let mode = validate_log_capture_mode(&body.log_capture_mode)?;
            let client = sanitize_client_logs(body.client_logs.clone().unwrap_or_default(), mode)?;
            // Snapshot taken after validation, not before: a request that 400s shouldn't
            // pay for a ring-buffer lock acquisition.
            let server = log_ring_buffer::snapshot_for_mode(mode);
            Some(serde_json::json!({
                "mode": mode.as_str(),
                "collected_at": Utc::now(),
                "client": client,
                "server": server,
            }))
        }
    };

    let is_urgent = URGENT_SEVERITIES.contains(&severity.as_str());
    let due_date = if is_urgent {
        Utc::now() + chrono::Duration::seconds(default_urgent_age_secs())
    } else {
        Utc::now() + chrono::Duration::hours(72)
    };

    let query = format!(
        "INSERT INTO support_tickets
            (title, body, reporter_user_id, reporter_role, is_urgent, screenshot_key, log_text,
             severity, due_date, diagnostic_context, attached_logs)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING {}",
        TICKET_COLUMNS
    );

    let result = sqlx::query_as::<_, TicketItem>(&query)
        .bind(&body.title)
        .bind(&body.body)
        .bind(claims.user_id)
        .bind(&claims.role)
        .bind(is_urgent)
        .bind(&body.screenshot_key)
        .bind(&body.log_text)
        .bind(&severity)
        .bind(due_date)
        .bind(&body.diagnostic_context)
        .bind(&attached_logs)
        .fetch_one(pool.get_ref())
        .await;

    let ticket = result.map_err(|e| {
        error!(error = ?e, "[TICKETS] failed to create ticket");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(ticket))
}

/// GET /api/tickets?bucket=free|ongoing|resolved|escalated&urgent_only=true — backs BOTH the
/// `tickets` board and the `techadmin_calendar` tab (`TicketDeadlineCalendar.tsx` hits this same
/// endpoint), so the guard is an OR across the two tab keys -- without it, `techadmin_calendar`
/// could never be an independent grant (enabling only the calendar would render a tab that
/// 403s on load). `ongoing` filters to the caller's own assigned tickets; other buckets are
/// instance-wide.
pub async fn list_tickets(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    query: web::Query<std::collections::HashMap<String, String>>,
) -> Result<HttpResponse, ApiError> {
    let claims = require_any_tab_access(&req, &[TAB_TICKETS, TAB_TECHADMIN_CALENDAR])?;

    let bucket = query.get("bucket").map(|s| s.as_str()).unwrap_or("free");
    if !["free", "ongoing", "resolved", "escalated"].contains(&bucket) {
        return Err(ApiError::BadRequest("invalid bucket".into()));
    }
    let urgent_only = query
        .get("urgent_only")
        .map(|v| v == "true")
        .unwrap_or(false);

    let sql = if bucket == "ongoing" {
        format!(
            "SELECT {} FROM support_tickets WHERE status = 'ongoing' AND assignee_tech_admin_id = $1
             {} ORDER BY created_at DESC",
            TICKET_LIST_COLUMNS,
            if urgent_only { "AND is_urgent = true" } else { "" }
        )
    } else {
        format!(
            "SELECT {} FROM support_tickets WHERE status = $1::text
             {} ORDER BY created_at DESC",
            TICKET_LIST_COLUMNS,
            if urgent_only {
                "AND is_urgent = true"
            } else {
                ""
            }
        )
    };

    let result = if bucket == "ongoing" {
        sqlx::query_as::<_, TicketListItem>(&sql)
            .bind(claims.user_id)
            .fetch_all(pool.get_ref())
            .await
    } else {
        sqlx::query_as::<_, TicketListItem>(&sql)
            .bind(bucket)
            .fetch_all(pool.get_ref())
            .await
    };

    let items = result.map_err(|e| {
        error!(error = ?e, "[TICKETS] failed to list tickets");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(items))
}

/// GET /api/tickets/{id} — single-ticket detail, backing the tech-admin detail modal. This is
/// the only endpoint that returns the full `attached_logs` / `diagnostic_context` payloads;
/// `list_tickets` returns presence booleans instead (see `TICKET_LIST_COLUMNS`).
///
/// Guarded the same way as `list_tickets` (OR across TAB_TICKETS / TAB_TECHADMIN_CALENDAR): the
/// modal is opened from both the ticket board and the deadline calendar, and gating on
/// TAB_TICKETS alone would 403 anyone holding only the calendar grant.
pub async fn get_ticket(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    require_any_tab_access(&req, &[TAB_TICKETS, TAB_TECHADMIN_CALENDAR])?;
    let ticket_id = path.into_inner();

    let sql = format!(
        "SELECT {} FROM support_tickets WHERE id = $1",
        TICKET_COLUMNS
    );

    let ticket = sqlx::query_as::<_, TicketItem>(&sql)
        .bind(ticket_id)
        .fetch_optional(pool.get_ref())
        .await
        .map_err(|e| {
            error!(error = ?e, "[TICKETS] failed to fetch ticket detail");
            ApiError::Db(e)
        })?
        .ok_or_else(|| ApiError::NotFound("Ticket not found".into()))?;

    Ok(HttpResponse::Ok().json(ticket))
}

/// POST /api/tickets/{id}/claim — conditional claim; zero rows affected means someone else
/// got there first, surfaced as 409 so the UI can refetch the board.
pub async fn claim_ticket(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    let claims = require_tab_access(&req, TAB_TICKETS)?;
    let ticket_id = path.into_inner();

    let result = sqlx::query!(
        "UPDATE support_tickets SET status = 'ongoing', assignee_tech_admin_id = $1, updated_at = NOW()
         WHERE id = $2 AND status = 'free' AND assignee_tech_admin_id IS NULL",
        claims.user_id,
        ticket_id
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "[TICKETS] failed to claim ticket");
        ApiError::Db(e)
    })?;

    if result.rows_affected() == 0 {
        return Err(ApiError::Conflict("Ticket already claimed".into()));
    }

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })))
}

/// POST /api/tickets/{id}/unclaim — assignee-only; conditional guard prevents acting on a
/// ticket reassigned away mid-flight.
pub async fn unclaim_ticket(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    let claims = require_tab_access(&req, TAB_TICKETS)?;
    let ticket_id = path.into_inner();

    let result = sqlx::query!(
        "UPDATE support_tickets SET status = 'free', assignee_tech_admin_id = NULL, updated_at = NOW()
         WHERE id = $1 AND assignee_tech_admin_id = $2",
        ticket_id,
        claims.user_id
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "[TICKETS] failed to unclaim ticket");
        ApiError::Db(e)
    })?;

    if result.rows_affected() == 0 {
        return Err(ApiError::Conflict("Ticket is not assigned to you".into()));
    }

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })))
}

/// POST /api/tickets/{id}/resolve — assignee, Head Tech Admin, or Super Admin.
pub async fn resolve_ticket(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
    body: web::Json<ResolveTicketRequest>,
) -> Result<HttpResponse, ApiError> {
    let claims = require_tab_access(&req, TAB_TICKETS)?;
    let ticket_id = path.into_inner();
    let is_override = claims.is_head || claims.role == "super_admin";

    let result = sqlx::query!(
        "UPDATE support_tickets SET status = 'resolved', resolution_notes = $1, resolved_at = NOW(), updated_at = NOW()
         WHERE id = $2 AND (assignee_tech_admin_id = $3 OR $4)",
        body.resolution_notes,
        ticket_id,
        claims.user_id,
        is_override
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "[TICKETS] failed to resolve ticket");
        ApiError::Db(e)
    })?;

    if result.rows_affected() == 0 {
        return Err(ApiError::Conflict("Ticket is not assigned to you".into()));
    }

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })))
}

/// PATCH /api/tickets/{id}/due-date — manually reschedule a ticket's SLA deadline.
///
/// Backs drag-to-reschedule on the Tech Admin ticket deadline calendar. Guarded by
/// `require_any_tab_access` over the same pair as `list_tickets`, so anyone who can *see* the
/// deadline calendar can move a deadline on it, and revoking either tab revokes this too.
///
/// Blocked on resolved tickets: `due_date` is what `ticket_sla_worker` reads to flag
/// `needs_attention`, and pushing a fresh deadline onto a closed ticket would resurrect it in
/// the SLA sweep without reopening it. Logged to `audit_logs` because this is the only way a
/// human can override a server-derived SLA value.
pub async fn update_ticket_due_date(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
    body: web::Json<UpdateTicketDueDateRequest>,
) -> Result<HttpResponse, ApiError> {
    let claims = require_any_tab_access(&req, &[TAB_TICKETS, TAB_TECHADMIN_CALENDAR])?;
    let ticket_id = path.into_inner();

    let current = sqlx::query!(
        "SELECT status FROM support_tickets WHERE id = $1",
        ticket_id
    )
    .fetch_optional(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "[TICKETS] failed to load ticket for due-date update");
        ApiError::Db(e)
    })?
    .ok_or_else(|| ApiError::NotFound("Ticket not found".into()))?;

    if current.status == "resolved" {
        return Err(ApiError::Conflict(
            "Cannot change the due date of a resolved ticket".into(),
        ));
    }

    sqlx::query!(
        "UPDATE support_tickets SET due_date = $1, updated_at = NOW() WHERE id = $2",
        body.due_date,
        ticket_id
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "[TICKETS] failed to update ticket due date");
        ApiError::Db(e)
    })?;

    log_event(
        pool.get_ref(),
        LogEventParams {
            category: "ticket",
            event_type: "ticket.due_date_updated",
            severity: "info",
            actor_user_id: Some(claims.user_id),
            actor_npub: Some(&claims.sub),
            actor_role: Some(&claims.role),
            message: "Ticket due date rescheduled manually",
            details: Some(serde_json::json!({
                "ticket_id": ticket_id,
                "due_date": body.due_date,
            })),
        },
    )
    .await;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })))
}

/// POST /api/tickets/{id}/reassign — Head Tech Admin/Super Admin only, AND the tickets tab
/// must still be enabled for tech_admin (the two guards AND, so revoking `tech_admin x
/// tickets` also revokes the Head's reassign power). Bypasses the claim-from-free gate;
/// blocked on already-resolved tickets (reopening a closed ticket via reassignment isn't a
/// supported action).
pub async fn reassign_ticket(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
    body: web::Json<ReassignTicketRequest>,
) -> Result<HttpResponse, ApiError> {
    require_tab_access(&req, TAB_TICKETS)?;
    require_head_tech_admin(&req)?;
    let ticket_id = path.into_inner();

    // `deactivated_at IS NULL`: a deactivated tech admin cannot log in, so reassigning a
    // ticket to them would hand it to someone with no way to act on it.
    let target = sqlx::query!(
        "SELECT id FROM users
         WHERE npub = $1 AND is_tech_admin = true AND approval_status = 'approved'
           AND deactivated_at IS NULL",
        body.tech_admin_npub
    )
    .fetch_optional(pool.get_ref())
    .await;

    let target_id = match target {
        Ok(Some(row)) => row.id,
        Ok(None) => {
            return Err(ApiError::NotFound(
                "Target is not an active, approved tech admin".into(),
            ))
        }
        Err(e) => {
            error!(error = ?e, "[TICKETS] failed to resolve reassign target");
            return Err(ApiError::Db(e));
        }
    };

    let result = sqlx::query!(
        "UPDATE support_tickets SET assignee_tech_admin_id = $1, status = 'ongoing', updated_at = NOW()
         WHERE id = $2 AND status != 'resolved'",
        target_id,
        ticket_id
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "[TICKETS] failed to reassign ticket");
        ApiError::Db(e)
    })?;

    if result.rows_affected() == 0 {
        return Err(ApiError::Conflict(
            "Ticket not found or already resolved".into(),
        ));
    }

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })))
}

/// Flattens an `attached_logs` envelope (`{ mode, collected_at, client: [...], server: [...] }`)
/// into rendered, GitHub-ready lines. Returns `(mode, client_lines, server_lines)`.
///
/// Tolerant of `None` and of malformed/legacy shapes -- anything that doesn't parse as expected
/// yields empty vectors rather than an error. A broken log payload must never block an
/// escalation; `escalation_deliverer` stays free of this envelope's shape entirely.
fn render_attached_logs(
    value: Option<&serde_json::Value>,
) -> (Option<String>, Vec<String>, Vec<String>) {
    let Some(value) = value else {
        return (None, Vec::new(), Vec::new());
    };

    let mode = value.get("mode").and_then(|v| v.as_str()).map(String::from);

    let render_client = |entries: &serde_json::Value| -> Vec<String> {
        entries
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|e| {
                        let ts = e.get("ts").and_then(|v| v.as_str()).unwrap_or("?");
                        let level = e.get("level").and_then(|v| v.as_str()).unwrap_or("log");
                        let source = e.get("source").and_then(|v| v.as_str());
                        let message = e.get("message").and_then(|v| v.as_str())?;
                        Some(match source {
                            Some(src) => {
                                format!("[{}] {} ({}) {}", ts, level.to_uppercase(), src, message)
                            }
                            None => format!("[{}] {} {}", ts, level.to_uppercase(), message),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default()
    };

    let render_server = |entries: &serde_json::Value| -> Vec<String> {
        entries
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|e| {
                        let ts = e.get("ts").and_then(|v| v.as_str()).unwrap_or("?");
                        let level = e.get("level").and_then(|v| v.as_str()).unwrap_or("?");
                        let target = e.get("target").and_then(|v| v.as_str()).unwrap_or("?");
                        let message = e.get("message").and_then(|v| v.as_str())?;
                        Some(format!("[{}] {} {}: {}", ts, level, target, message))
                    })
                    .collect()
            })
            .unwrap_or_default()
    };

    let client_lines = value.get("client").map(render_client).unwrap_or_default();
    let server_lines = value.get("server").map(render_server).unwrap_or_default();

    (mode, client_lines, server_lines)
}

/// POST /api/tickets/{id}/escalate — assignee-only. Marks the ticket escalated first, then
/// attempts delivery; a GitHub API failure never blocks or rolls back the escalation itself
/// (surfaced via `escalation_delivery_status = 'failed'` instead), per the repo's
/// runtime-errors-must-never-crash / must-surface-to-user contract.
pub async fn escalate_ticket(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
    body: web::Json<EscalateTicketRequest>,
) -> Result<HttpResponse, ApiError> {
    let claims = require_tab_access(&req, TAB_TICKETS)?;
    let ticket_id = path.into_inner();
    validate_escalation_request(&body)?;

    let ticket = sqlx::query!(
        "SELECT title, body, log_text, attached_logs, diagnostic_context, screenshot_key,
                assignee_tech_admin_id
         FROM support_tickets WHERE id = $1",
        ticket_id
    )
    .fetch_optional(pool.get_ref())
    .await;

    let ticket = match ticket {
        Ok(Some(t)) => t,
        Ok(None) => return Err(ApiError::NotFound("Ticket not found".into())),
        Err(e) => {
            error!(error = ?e, "[TICKETS] failed to fetch ticket for escalation");
            return Err(ApiError::Db(e));
        }
    };

    if ticket.assignee_tech_admin_id != Some(claims.user_id) {
        return Err(ApiError::Forbidden("Ticket is not assigned to you".into()));
    }

    let (log_mode, client_logs, server_logs) = render_attached_logs(ticket.attached_logs.as_ref());

    let ctx = EscalationContext {
        ticket_id,
        title: &ticket.title,
        body: &ticket.body,
        escalation_title: &body.title,
        escalation_body: &body.body,
        urgency: &body.urgency,
        log_text: ticket.log_text.as_deref(),
        log_mode: log_mode.as_deref(),
        client_logs: &client_logs,
        server_logs: &server_logs,
        diagnostic_context: ticket.diagnostic_context.as_ref(),
        has_screenshot: ticket.screenshot_key.is_some(),
        dashboard_url: dashboard_ticket_url(ticket_id),
    };

    let delivery = deliver_escalation(&ctx).await;

    let mut tx = pool.begin().await.map_err(|e| {
        error!(error = ?e, "[TICKETS] failed to start escalation transaction");
        ApiError::Db(e)
    })?;

    // Tighter, maintainer-facing SLA window on escalation than the initial filing window.
    let escalated_due_date = Utc::now() + chrono::Duration::hours(24);

    sqlx::query!(
        "UPDATE support_tickets SET
            status = 'escalated', escalated_at = NOW(), escalated_by_tech_admin_id = $1,
            escalation_title = $2, escalation_body = $3, escalation_urgency = $4,
            escalation_delivery_status = $5, escalation_reference_url = $6, due_date = $7,
            updated_at = NOW()
         WHERE id = $8",
        claims.user_id,
        body.title,
        body.body,
        body.urgency,
        delivery.delivery_status,
        delivery.reference_url,
        escalated_due_date,
        ticket_id
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| {
        error!(error = ?e, "[TICKETS] failed to update ticket with escalation");
        ApiError::Db(e)
    })?;

    sqlx::query!(
        "INSERT INTO ticket_escalation_history
            (ticket_id, escalated_by_tech_admin_id, title, body, urgency, delivery_status, reference_url)
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
        ticket_id,
        claims.user_id,
        body.title,
        body.body,
        body.urgency,
        delivery.delivery_status,
        delivery.reference_url
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| {
        error!(error = ?e, "[TICKETS] failed to insert escalation history row");
        ApiError::Db(e)
    })?;

    tx.commit().await.map_err(|e| {
        error!(error = ?e, "[TICKETS] failed to commit escalation");
        ApiError::Db(e)
    })?;

    log_event(
        pool.get_ref(),
        LogEventParams {
            category: "ticket",
            event_type: "ticket.escalated",
            severity: "warning",
            actor_user_id: Some(claims.user_id),
            actor_npub: Some(&claims.sub),
            actor_role: Some(&claims.role),
            message: "Ticket escalated to maintainer team",
            details: Some(serde_json::json!({
                "ticket_id": ticket_id,
                "delivery_status": delivery.delivery_status,
            })),
        },
    )
    .await;

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "status": "ok",
        "escalation_delivery_status": delivery.delivery_status,
        "escalation_reference_url": delivery.reference_url,
    })))
}

/// GET /api/tickets/{id}/escalation-history — full audit trail for one ticket.
pub async fn get_escalation_history(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    require_tab_access(&req, TAB_TICKETS)?;
    let ticket_id = path.into_inner();

    let result = sqlx::query_as::<_, TicketEscalationHistoryItem>(
        "SELECT id, ticket_id, escalated_by_tech_admin_id, title, body, urgency, delivery_status, reference_url, created_at
         FROM ticket_escalation_history WHERE ticket_id = $1 ORDER BY created_at DESC",
    )
    .bind(ticket_id)
    .fetch_all(pool.get_ref())
    .await;

    let items = result.map_err(|e| {
        error!(error = ?e, "[TICKETS] failed to fetch escalation history");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(items))
}
