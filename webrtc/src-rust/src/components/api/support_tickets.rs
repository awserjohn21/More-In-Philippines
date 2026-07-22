//! Support ticket handlers: filing (lawyer/super_admin), the tech-admin board
//! (claim/unclaim/resolve/reassign), and escalation to the maintainer team.

use actix_web::{web, HttpRequest, HttpResponse, Responder};
use chrono::Utc;
use sqlx::PgPool;
use tracing::error;

use crate::components::api::tech_admin_onboarding::{require_head_tech_admin, require_tech_admin};
use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::escalation_deliverer::{deliver_escalation, EscalationContext};
use crate::components::structs::support_ticket::{
    CreateTicketRequest, EscalateTicketRequest, ReassignTicketRequest, ResolveTicketRequest,
    TicketEscalationHistoryItem, TicketItem, URGENT_SEVERITIES, VALID_SEVERITIES,
};

/// Server-side caps, re-checked regardless of what the client already enforced.
const MAX_LOG_TEXT_BYTES: usize = 10_000;
const MAX_SCREENSHOT_BYTES: usize = 3 * 1024 * 1024; // ~3 MB, consistent with the image/PDF-only V0 attachment scope.
/// `diagnostic_context` is free-form JSONB from any authenticated caller -- capped to
/// prevent a JSONB-bloat DoS via the universal escalation widget.
const MAX_DIAGNOSTIC_CONTEXT_BYTES: usize = 16 * 1024;

fn default_urgent_age_secs() -> i64 {
    std::env::var("SLA_URGENT_AGE_SECS")
        .ok()
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(14_400) // 4h, matching ticket_sla_worker's default so the calendar and
                           // SLA-flag thresholds agree.
}

/// Validates `severity` against the fixed Debian-style set, defaulting to `"normal"` when
/// omitted. Rejects anything else outright (ASVS V5) rather than silently coercing it.
fn validate_severity(severity: &Option<String>) -> Result<String, HttpResponse> {
    match severity {
        None => Ok("normal".to_string()),
        Some(s) if VALID_SEVERITIES.contains(&s.as_str()) => Ok(s.clone()),
        Some(_) => Err(HttpResponse::BadRequest().json(serde_json::json!({
            "error": "severity must be one of: critical, grave, serious, normal, minor, wishlist",
            "code": "INVALID_SEVERITY"
        }))),
    }
}

fn validate_diagnostic_context(ctx: &Option<serde_json::Value>) -> Result<(), HttpResponse> {
    match ctx {
        Some(value) => {
            let size = serde_json::to_vec(value).map(|b| b.len()).unwrap_or(0);
            if size > MAX_DIAGNOSTIC_CONTEXT_BYTES {
                return Err(HttpResponse::BadRequest().json(serde_json::json!({
                    "error": "diagnostic_context exceeds the size limit", "code": "DIAGNOSTIC_CONTEXT_TOO_LARGE"
                })));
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
fn validate_screenshot(screenshot_key: &Option<String>) -> Result<(), HttpResponse> {
    let Some(key) = screenshot_key else {
        return Ok(());
    };
    if !key.starts_with("data:image/") || !key.contains(";base64,") {
        return Err(HttpResponse::BadRequest().json(serde_json::json!({
            "error": "screenshot_key must be a base64 image data URL",
            "code": "INVALID_SCREENSHOT"
        })));
    }
    let b64_part = key.split(";base64,").nth(1).unwrap_or("");
    use base64::{engine::general_purpose, Engine as _};
    match general_purpose::STANDARD.decode(b64_part) {
        Ok(bytes) if bytes.len() <= MAX_SCREENSHOT_BYTES => Ok(()),
        Ok(_) => Err(HttpResponse::BadRequest().json(serde_json::json!({
            "error": "screenshot exceeds the size limit", "code": "SCREENSHOT_TOO_LARGE"
        }))),
        Err(_) => Err(HttpResponse::BadRequest().json(serde_json::json!({
            "error": "screenshot_key is not valid base64", "code": "INVALID_SCREENSHOT"
        }))),
    }
}

/// Byte-length cap, not JS `.length` — a client-side character-count cap and a server-side
/// byte cap aren't the same number once multi-byte UTF-8 is involved.
fn validate_log_text(log_text: &Option<String>) -> Result<(), HttpResponse> {
    match log_text {
        Some(text) if text.len() > MAX_LOG_TEXT_BYTES => {
            Err(HttpResponse::BadRequest().json(serde_json::json!({
                "error": "log_text exceeds the size limit", "code": "LOG_TEXT_TOO_LARGE"
            })))
        }
        _ => Ok(()),
    }
}

const TICKET_COLUMNS: &str = "id, title, body, reporter_user_id, reporter_role, is_urgent, status,
    assignee_tech_admin_id, screenshot_key, log_text, resolution_notes, resolved_at,
    escalated_at, escalated_by_tech_admin_id, escalation_title, escalation_body,
    escalation_urgency, escalation_delivery_status, escalation_reference_url,
    needs_attention, severity, due_date, diagnostic_context, created_at, updated_at";

/// POST /api/tickets — file a new ticket. Any authenticated role may call this (universal
/// escalation, Debian reportbug-style) — still behind `bearer_auth_middleware`, so anonymous
/// callers are rejected upstream. `reporter_role` is bound from `claims.role`, never the
/// body. `is_urgent` and `due_date` are derived server-side from `severity`, never accepted
/// from the client.
pub async fn create_ticket(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    body: web::Json<CreateTicketRequest>,
) -> impl Responder {
    let claims = match check_auth_bearer(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    let severity = match validate_severity(&body.severity) {
        Ok(s) => s,
        Err(resp) => return resp,
    };
    if let Err(resp) = validate_screenshot(&body.screenshot_key) {
        return resp;
    }
    if let Err(resp) = validate_log_text(&body.log_text) {
        return resp;
    }
    if let Err(resp) = validate_diagnostic_context(&body.diagnostic_context) {
        return resp;
    }

    let is_urgent = URGENT_SEVERITIES.contains(&severity.as_str());
    let due_date = if is_urgent {
        Utc::now() + chrono::Duration::seconds(default_urgent_age_secs())
    } else {
        Utc::now() + chrono::Duration::hours(72)
    };

    let query = format!(
        "INSERT INTO support_tickets
            (title, body, reporter_user_id, reporter_role, is_urgent, screenshot_key, log_text,
             severity, due_date, diagnostic_context)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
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
        .fetch_one(pool.get_ref())
        .await;

    match result {
        Ok(ticket) => HttpResponse::Ok().json(ticket),
        Err(e) => {
            error!(error = ?e, "[TICKETS] failed to create ticket");
            HttpResponse::InternalServerError()
                .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }))
        }
    }
}

/// GET /api/tickets?bucket=free|ongoing|resolved|escalated&urgent_only=true — tech-admin-only.
/// `ongoing` filters to the caller's own assigned tickets; other buckets are instance-wide.
pub async fn list_tickets(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    query: web::Query<std::collections::HashMap<String, String>>,
) -> impl Responder {
    let claims = match require_tech_admin(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    let bucket = query.get("bucket").map(|s| s.as_str()).unwrap_or("free");
    if !["free", "ongoing", "resolved", "escalated"].contains(&bucket) {
        return HttpResponse::BadRequest()
            .json(serde_json::json!({ "error": "invalid bucket", "code": "INVALID_BUCKET" }));
    }
    let urgent_only = query
        .get("urgent_only")
        .map(|v| v == "true")
        .unwrap_or(false);

    let sql = if bucket == "ongoing" {
        format!(
            "SELECT {} FROM support_tickets WHERE status = 'ongoing' AND assignee_tech_admin_id = $1
             {} ORDER BY created_at DESC",
            TICKET_COLUMNS,
            if urgent_only { "AND is_urgent = true" } else { "" }
        )
    } else {
        format!(
            "SELECT {} FROM support_tickets WHERE status = $1::text
             {} ORDER BY created_at DESC",
            TICKET_COLUMNS,
            if urgent_only {
                "AND is_urgent = true"
            } else {
                ""
            }
        )
    };

    let result = if bucket == "ongoing" {
        sqlx::query_as::<_, TicketItem>(&sql)
            .bind(claims.user_id)
            .fetch_all(pool.get_ref())
            .await
    } else {
        sqlx::query_as::<_, TicketItem>(&sql)
            .bind(bucket)
            .fetch_all(pool.get_ref())
            .await
    };

    match result {
        Ok(items) => HttpResponse::Ok().json(items),
        Err(e) => {
            error!(error = ?e, "[TICKETS] failed to list tickets");
            HttpResponse::InternalServerError()
                .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }))
        }
    }
}

/// POST /api/tickets/{id}/claim — conditional claim; zero rows affected means someone else
/// got there first, surfaced as 409 so the UI can refetch the board.
pub async fn claim_ticket(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
) -> impl Responder {
    let claims = match require_tech_admin(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };
    let ticket_id = path.into_inner();

    let result = sqlx::query!(
        "UPDATE support_tickets SET status = 'ongoing', assignee_tech_admin_id = $1, updated_at = NOW()
         WHERE id = $2 AND status = 'free' AND assignee_tech_admin_id IS NULL",
        claims.user_id,
        ticket_id
    )
    .execute(pool.get_ref())
    .await;

    match result {
        Ok(r) if r.rows_affected() == 0 => HttpResponse::Conflict().json(serde_json::json!({
            "error": "Ticket already claimed", "code": "ALREADY_CLAIMED"
        })),
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })),
        Err(e) => {
            error!(error = ?e, "[TICKETS] failed to claim ticket");
            HttpResponse::InternalServerError()
                .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }))
        }
    }
}

/// POST /api/tickets/{id}/unclaim — assignee-only; conditional guard prevents acting on a
/// ticket reassigned away mid-flight.
pub async fn unclaim_ticket(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
) -> impl Responder {
    let claims = match require_tech_admin(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };
    let ticket_id = path.into_inner();

    let result = sqlx::query!(
        "UPDATE support_tickets SET status = 'free', assignee_tech_admin_id = NULL, updated_at = NOW()
         WHERE id = $1 AND assignee_tech_admin_id = $2",
        ticket_id,
        claims.user_id
    )
    .execute(pool.get_ref())
    .await;

    match result {
        Ok(r) if r.rows_affected() == 0 => HttpResponse::Conflict().json(serde_json::json!({
            "error": "Ticket is not assigned to you", "code": "NOT_ASSIGNEE"
        })),
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })),
        Err(e) => {
            error!(error = ?e, "[TICKETS] failed to unclaim ticket");
            HttpResponse::InternalServerError()
                .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }))
        }
    }
}

/// POST /api/tickets/{id}/resolve — assignee, Head Tech Admin, or Super Admin.
pub async fn resolve_ticket(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
    body: web::Json<ResolveTicketRequest>,
) -> impl Responder {
    let claims = match require_tech_admin(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };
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
    .await;

    match result {
        Ok(r) if r.rows_affected() == 0 => HttpResponse::Conflict().json(serde_json::json!({
            "error": "Ticket is not assigned to you", "code": "NOT_ASSIGNEE"
        })),
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })),
        Err(e) => {
            error!(error = ?e, "[TICKETS] failed to resolve ticket");
            HttpResponse::InternalServerError()
                .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }))
        }
    }
}

/// POST /api/tickets/{id}/reassign — Head Tech Admin/Super Admin only. Bypasses the
/// claim-from-free gate; blocked on already-resolved tickets (reopening a closed ticket via
/// reassignment isn't a supported action).
pub async fn reassign_ticket(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
    body: web::Json<ReassignTicketRequest>,
) -> impl Responder {
    if let Err(resp) = require_head_tech_admin(&req) {
        return resp;
    }
    let ticket_id = path.into_inner();

    let target = sqlx::query!(
        "SELECT id FROM users WHERE npub = $1 AND is_tech_admin = true AND approval_status = 'approved'",
        body.tech_admin_npub
    )
    .fetch_optional(pool.get_ref())
    .await;

    let target_id = match target {
        Ok(Some(row)) => row.id,
        Ok(None) => {
            return HttpResponse::NotFound().json(serde_json::json!({
                "error": "Target is not an approved tech admin", "code": "NOT_FOUND"
            }))
        }
        Err(e) => {
            error!(error = ?e, "[TICKETS] failed to resolve reassign target");
            return HttpResponse::InternalServerError()
                .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }));
        }
    };

    let result = sqlx::query!(
        "UPDATE support_tickets SET assignee_tech_admin_id = $1, status = 'ongoing', updated_at = NOW()
         WHERE id = $2 AND status != 'resolved'",
        target_id,
        ticket_id
    )
    .execute(pool.get_ref())
    .await;

    match result {
        Ok(r) if r.rows_affected() == 0 => HttpResponse::Conflict().json(serde_json::json!({
            "error": "Ticket not found or already resolved", "code": "CANNOT_REASSIGN"
        })),
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })),
        Err(e) => {
            error!(error = ?e, "[TICKETS] failed to reassign ticket");
            HttpResponse::InternalServerError()
                .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }))
        }
    }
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
) -> impl Responder {
    let claims = match require_tech_admin(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };
    let ticket_id = path.into_inner();

    let ticket = sqlx::query!(
        "SELECT title, body, log_text, screenshot_key, assignee_tech_admin_id
         FROM support_tickets WHERE id = $1",
        ticket_id
    )
    .fetch_optional(pool.get_ref())
    .await;

    let ticket = match ticket {
        Ok(Some(t)) => t,
        Ok(None) => {
            return HttpResponse::NotFound()
                .json(serde_json::json!({ "error": "Ticket not found", "code": "NOT_FOUND" }))
        }
        Err(e) => {
            error!(error = ?e, "[TICKETS] failed to fetch ticket for escalation");
            return HttpResponse::InternalServerError()
                .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }));
        }
    };

    if ticket.assignee_tech_admin_id != Some(claims.user_id) {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "error": "Ticket is not assigned to you", "code": "NOT_ASSIGNEE"
        }));
    }

    let ctx = EscalationContext {
        ticket_id,
        title: &ticket.title,
        body: &ticket.body,
        escalation_title: &body.title,
        escalation_body: &body.body,
        urgency: &body.urgency,
        log_text: ticket.log_text.as_deref(),
        has_screenshot: ticket.screenshot_key.is_some(),
        dashboard_url: dashboard_ticket_url(ticket_id),
    };

    let delivery = deliver_escalation(&ctx).await;

    let mut tx = match pool.begin().await {
        Ok(t) => t,
        Err(e) => {
            error!(error = ?e, "[TICKETS] failed to start escalation transaction");
            return HttpResponse::InternalServerError()
                .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }));
        }
    };

    // Tighter, maintainer-facing SLA window on escalation than the initial filing window.
    let escalated_due_date = Utc::now() + chrono::Duration::hours(24);

    if let Err(e) = sqlx::query!(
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
    {
        error!(error = ?e, "[TICKETS] failed to update ticket with escalation");
        return HttpResponse::InternalServerError()
            .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }));
    }

    if let Err(e) = sqlx::query!(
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
    {
        error!(error = ?e, "[TICKETS] failed to insert escalation history row");
        return HttpResponse::InternalServerError().json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }));
    }

    if let Err(e) = tx.commit().await {
        error!(error = ?e, "[TICKETS] failed to commit escalation");
        return HttpResponse::InternalServerError()
            .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }));
    }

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

    HttpResponse::Ok().json(serde_json::json!({
        "status": "ok",
        "escalation_delivery_status": delivery.delivery_status,
        "escalation_reference_url": delivery.reference_url,
    }))
}

/// GET /api/tickets/{id}/escalation-history — full audit trail for one ticket.
pub async fn get_escalation_history(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
) -> impl Responder {
    if let Err(resp) = require_tech_admin(&req) {
        return resp;
    }
    let ticket_id = path.into_inner();

    let result = sqlx::query_as::<_, TicketEscalationHistoryItem>(
        "SELECT id, ticket_id, escalated_by_tech_admin_id, title, body, urgency, delivery_status, reference_url, created_at
         FROM ticket_escalation_history WHERE ticket_id = $1 ORDER BY created_at DESC",
    )
    .bind(ticket_id)
    .fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(items) => HttpResponse::Ok().json(items),
        Err(e) => {
            error!(error = ?e, "[TICKETS] failed to fetch escalation history");
            HttpResponse::InternalServerError()
                .json(serde_json::json!({ "error": "DB error", "code": "DB_ERROR" }))
        }
    }
}
