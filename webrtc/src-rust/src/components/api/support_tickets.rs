//! Support ticket filing. Every authenticated role may file one (universal escalation,
//! Debian reportbug-style) -- the row exists for audit/traceability, but the ticket itself is
//! worked entirely in GitHub: `services::github_issue_outbox` files it as an issue in the
//! background after this handler returns. There is no more in-platform ticket board
//! (claim/unclaim/resolve/reassign/escalate/due-date) -- that whole surface, and the Tech Admin
//! role that operated it, was removed by issue #272 / AD-100.

use actix_web::{web, HttpRequest, HttpResponse};
use chrono::Utc;
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::errors::ApiError;
use crate::components::services::log_ring_buffer;
use crate::components::structs::support_ticket::{
    guess_target_repo, ClientLogEntry, CreateTicketRequest, LogCaptureMode, TicketItem,
    URGENT_SEVERITIES, VALID_LOG_CAPTURE_MODES, VALID_SEVERITIES, VALID_TARGET_REPOS,
};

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

/// Validates the reporter's confirmed destination repo, if sent. An omitted value (legacy
/// client, pre-dating the target-repo dropdown) falls back to the server-computed
/// `guess_target_repo` default rather than a hardcoded one -- the caller resolves that
/// fallback itself since it needs the ticket's title/body, not just this validation step.
fn validate_target_repo(target_repo: &Option<String>) -> Result<Option<String>, ApiError> {
    match target_repo {
        None => Ok(None),
        Some(t) if VALID_TARGET_REPOS.contains(&t.as_str()) => Ok(Some(t.clone())),
        Some(_) => Err(ApiError::BadRequest(
            "target_repo must be one of: maintainer, host".into(),
        )),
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

/// Full ticket row, used by `create_ticket`'s RETURNING clause.
const TICKET_COLUMNS: &str = "id, title, body, reporter_user_id, reporter_role, is_urgent,
    screenshot_key, log_text, severity, diagnostic_context, attached_logs,
    github_issue_url, github_delivery_status, target_repo, created_at, updated_at";

/// POST /api/tickets — file a new ticket. Any authenticated role may call this (universal
/// escalation, Debian reportbug-style, widened by `014_universal_escalation.sql`) — still
/// behind `bearer_auth_middleware`, so anonymous callers are rejected upstream. Deliberately
/// NOT gated by the tab authorization matrix: client and lawyer aren't in that matrix at all,
/// and the globally-mounted `EscalationWidget` posts here for every logged-in role, so a
/// matrix gate would 403 the majority of callers. `reporter_role` is bound from `claims.role`,
/// never the body. `is_urgent` is derived server-side from `severity`, never accepted from the
/// client. The per-IP Governor on this scope (main.rs) is what makes opening this up to every
/// role safe from a flood-filing standpoint.
///
/// Returns immediately after the INSERT — `github_delivery_status` starts at `'pending'` and
/// `github_issue_url` is `NULL`. Filing the actual GitHub issue is the background
/// `services::github_issue_outbox` worker's job; this handler never waits on GitHub.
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
    let target_repo = validate_target_repo(&body.target_repo)?
        .unwrap_or_else(|| guess_target_repo(&body.title, &body.body).to_string());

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

    let query = format!(
        "INSERT INTO support_tickets
            (title, body, reporter_user_id, reporter_role, is_urgent, screenshot_key, log_text,
             severity, diagnostic_context, attached_logs, target_repo)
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
        .bind(&body.diagnostic_context)
        .bind(&attached_logs)
        .bind(&target_repo)
        .fetch_one(pool.get_ref())
        .await;

    let ticket = result.map_err(|e| {
        error!(error = ?e, "[TICKETS] failed to create ticket");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(ticket))
}
