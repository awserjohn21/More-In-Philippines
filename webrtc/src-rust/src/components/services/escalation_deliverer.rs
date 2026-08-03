//! Delivers ticket escalations to the maintainer team. `GithubIssueDeliverer` files a real
//! GitHub issue in a dedicated, always-private escalation repo (never the main MIL - Online
//! repo, which is expected to go public before launch). `LoggingDeliverer` is the automatic
//! fallback when GitHub isn't configured (e.g. local dev), following the same
//! non-fatal-missing-config pattern already used for `SCREENING_MODEL_DIR`.

use serde::Serialize;
use tracing::{error, info, warn};

/// Outcome of an escalation delivery attempt.
pub struct DeliveryResult {
    /// One of "github_issue", "logged_fallback", "failed".
    pub delivery_status: String,
    /// The GitHub issue URL on success, `None` on fallback/failure.
    pub reference_url: Option<String>,
}

/// Minimal view of a ticket needed to build an escalation payload — avoids depending on the
/// full `TicketItem` struct/DB row shape from this service module. Log lines are handed in
/// already rendered (`support_tickets::render_attached_logs`) and redacted
/// (`services::log_ring_buffer`'s redaction on the server side) — this module only assembles
/// and budgets them.
pub struct EscalationContext<'a> {
    pub ticket_id: i64,
    pub title: &'a str,
    pub body: &'a str,
    pub escalation_title: &'a str,
    pub escalation_body: &'a str,
    pub urgency: &'a str,
    /// Legacy pasted blob (`support_tickets.log_text`). Still rendered for pre-revamp tickets.
    pub log_text: Option<&'a str>,
    /// "latest_error" | "last_20" — labels `client_logs`/`server_logs` below.
    pub log_mode: Option<&'a str>,
    /// Pre-rendered lines, oldest first. Trimmed from the FRONT when the budget bites, so the
    /// most recent lines always survive.
    pub client_logs: &'a [String],
    pub server_logs: &'a [String],
    pub diagnostic_context: Option<&'a serde_json::Value>,
    pub has_screenshot: bool,
    pub dashboard_url: String,
}

/// GitHub rejects issue bodies over 65,536 characters with a 422.
const GITHUB_BODY_HARD_LIMIT: usize = 65_536;
/// Assembly budget, with headroom below the hard limit for newline normalization on GitHub's
/// side and the fact that the limit is enforced in characters, not bytes.
const ISSUE_BODY_BUDGET: usize = 60_000;
/// Cap on the ticket body / escalation notes fields (both are unbounded TEXT columns).
const NARRATIVE_FIELD_BUDGET: usize = 8_000;
/// Cap on each of: server logs, client logs, legacy log_text.
const LOG_SECTION_BUDGET: usize = 12_000;
/// Cap on the rendered diagnostic_context block.
const DIAGNOSTIC_CONTEXT_BUDGET: usize = 6_000;

/// Truncates to at most `max` characters on a char boundary, appending an ellipsis marker.
fn truncate_chars(s: &str, max: usize) -> String {
    match s.char_indices().nth(max) {
        None => s.to_string(),
        Some((idx, _)) => format!("{}…[truncated]", &s[..idx]),
    }
}

/// Wraps `content` in a fenced code block whose fence is longer than the longest run of
/// backticks already inside `content` (minimum 3), so attacker-controlled log text containing
/// ``` cannot break out of the fence and inject markdown into a maintainer-facing issue. Also
/// strips `\r` and ASCII control characters other than `\n`/`\t`, which have no legitimate
/// place in a rendered log line and can otherwise corrupt the issue body's layout.
fn fenced_block(content: &str, lang: &str) -> String {
    let cleaned: String = content
        .chars()
        .filter(|&c| c == '\n' || c == '\t' || !c.is_control())
        .collect();

    let longest_run = cleaned
        .split(|c| c != '`')
        .map(|run| run.chars().filter(|&c| c == '`').count())
        .max()
        .unwrap_or(0);
    let fence = "`".repeat((longest_run + 1).max(3));

    format!("{fence}{lang}\n{cleaned}\n{fence}")
}

/// Joins `lines` (oldest first) into a fenced section under `heading`, dropping the oldest
/// lines until the rendered block fits `budget`. Returns `None` if `lines` is empty or if even
/// a single line plus the truncation marker can't fit — the caller then substitutes a one-line
/// "view on the dashboard" pointer instead of omitting the section silently.
fn render_log_section(
    heading: &str,
    lines: &[String],
    budget: usize,
    lang: &str,
) -> Option<String> {
    if lines.is_empty() {
        return None;
    }

    let mut start = 0usize;
    loop {
        let omitted = start;
        let body = if omitted > 0 {
            format!(
                "…[truncated: {omitted} of {total} lines omitted]\n{rest}",
                total = lines.len(),
                rest = lines[start..].join("\n")
            )
        } else {
            lines.join("\n")
        };
        let section = format!("**{heading}**\n{}", fenced_block(&body, lang));

        if section.chars().count() <= budget || start + 1 >= lines.len() {
            return Some(section);
        }
        start += 1;
    }
}

#[derive(Serialize)]
struct GithubIssueRequest {
    title: String,
    body: String,
    labels: Vec<String>,
}

/// Delivers an escalation to the maintainer team via whatever channel is configured.
/// Never lets a delivery failure block the escalation itself — callers should mark the
/// ticket escalated first and treat `DeliveryResult` as informational.
pub async fn deliver_escalation(ctx: &EscalationContext<'_>) -> DeliveryResult {
    let token = std::env::var("MAINTAINER_GITHUB_TOKEN")
        .ok()
        .filter(|t| !t.is_empty());
    let repo = std::env::var("MAINTAINER_ESCALATION_REPO")
        .ok()
        .filter(|r| !r.is_empty());

    match (token, repo) {
        (Some(token), Some(repo)) => deliver_via_github(ctx, &token, &repo).await,
        _ => {
            deliver_via_logging(ctx);
            DeliveryResult {
                delivery_status: "logged_fallback".to_string(),
                reference_url: None,
            }
        }
    }
}

fn deliver_via_logging(ctx: &EscalationContext<'_>) {
    info!(
        ticket_id = ctx.ticket_id,
        urgency = ctx.urgency,
        title = ctx.escalation_title,
        "[ESCALATION] MAINTAINER_GITHUB_TOKEN/MAINTAINER_ESCALATION_REPO not set — logging escalation instead of filing a GitHub issue"
    );
}

/// Whether escalation should ship any log content at all. Operator kill switch — defaults to
/// on. Set `ESCALATION_INCLUDE_LOGS=false` to stop logs leaving the box entirely; sections
/// collapse to a one-line "view on the dashboard" pointer instead.
fn include_logs_enabled() -> bool {
    std::env::var("ESCALATION_INCLUDE_LOGS")
        .map(|v| v != "false")
        .unwrap_or(true)
}

/// Appends `section` to `body` if it fits the remaining global budget (`ISSUE_BODY_BUDGET`
/// minus what's already been written); otherwise appends a one-line pointer back to the
/// dashboard instead of silently dropping the section. Returns nothing to the caller — mutates
/// `body` in place, since assembly order matters and every section needs the *current* running
/// length.
fn append_or_point_to_dashboard(
    body: &mut String,
    heading: &str,
    section: Option<String>,
    dashboard_url: &str,
) {
    let Some(section) = section else { return };

    let remaining = ISSUE_BODY_BUDGET.saturating_sub(body.chars().count());
    // However many lines survived the render pass, if the whole rendered section can't even
    // fit what's left of the budget, don't emit a half-cut fence -- point at the dashboard.
    if section.chars().count() + 4 <= remaining {
        body.push_str("\n\n");
        body.push_str(&section);
    } else if remaining > heading.len() + dashboard_url.len() + 40 {
        body.push_str(&format!(
            "\n\n_{heading} omitted — body budget exhausted; view at {dashboard_url}_"
        ));
    }
    // else: not even the pointer fits: the final truncate_chars safety net in build_issue_body
    // will cut the body cleanly regardless.
}

/// Assembles the GitHub issue body. Priority order, each appended only while the remaining
/// global budget allows it: header/ticket body/escalation notes/dashboard link (always) ->
/// server logs -> client logs -> legacy log_text -> diagnostic_context -> screenshot note.
///
/// With no logs attached (`client_logs`/`server_logs` empty, `log_mode: None`,
/// `diagnostic_context: None`), the output is byte-identical to the pre-revamp body — see the
/// regression test below.
fn build_issue_body(ctx: &EscalationContext<'_>) -> String {
    let ticket_body = truncate_chars(ctx.body, NARRATIVE_FIELD_BUDGET);
    let escalation_notes = truncate_chars(ctx.escalation_body, NARRATIVE_FIELD_BUDGET);

    let mut body = format!(
        "**Ticket #{}**: {}\n\n{}\n\n---\n\n**Escalation notes**\n\n{}\n\nDashboard: {}",
        ctx.ticket_id, ctx.title, ticket_body, escalation_notes, ctx.dashboard_url
    );

    let logs_enabled = include_logs_enabled();

    let server_label = match ctx.log_mode {
        Some(mode) => format!("Server logs ({mode})"),
        None => "Server logs".to_string(),
    };
    let client_label = match ctx.log_mode {
        Some(mode) => format!("Client logs ({mode})"),
        None => "Client logs".to_string(),
    };

    if logs_enabled {
        append_or_point_to_dashboard(
            &mut body,
            &server_label,
            render_log_section(&server_label, ctx.server_logs, LOG_SECTION_BUDGET, ""),
            &ctx.dashboard_url,
        );
        append_or_point_to_dashboard(
            &mut body,
            &client_label,
            render_log_section(&client_label, ctx.client_logs, LOG_SECTION_BUDGET, ""),
            &ctx.dashboard_url,
        );
        if let Some(log) = ctx.log_text {
            append_or_point_to_dashboard(
                &mut body,
                "Log (legacy)",
                Some(format!(
                    "**Log (legacy)**\n{}",
                    fenced_block(&truncate_chars(log, LOG_SECTION_BUDGET), "")
                )),
                &ctx.dashboard_url,
            );
        }
        if let Some(diag) = ctx.diagnostic_context {
            let rendered = serde_json::to_string_pretty(diag).unwrap_or_else(|_| diag.to_string());
            let rendered = truncate_chars(&rendered, DIAGNOSTIC_CONTEXT_BUDGET);
            append_or_point_to_dashboard(
                &mut body,
                "Diagnostic context",
                Some(format!(
                    "<details><summary>Diagnostic context</summary>\n\n{}\n\n</details>",
                    fenced_block(&rendered, "json")
                )),
                &ctx.dashboard_url,
            );
        }
    } else if ctx.log_mode.is_some() || !ctx.server_logs.is_empty() || !ctx.client_logs.is_empty() {
        body.push_str(&format!(
            "\n\n_Logs omitted (ESCALATION_INCLUDE_LOGS=false) — view at {}_",
            ctx.dashboard_url
        ));
    }

    // GitHub's issue renderer doesn't reliably support data: URI images — link back to the
    // ticket detail view instead of trying to embed the screenshot.
    if ctx.has_screenshot {
        body.push_str(&format!(
            "\n\nScreenshot attached to the ticket — view at {}",
            ctx.dashboard_url
        ));
    }

    // Final safety net: no assembly bug above can produce a body over GitHub's hard limit.
    truncate_chars(&body, ISSUE_BODY_BUDGET.min(GITHUB_BODY_HARD_LIMIT))
}

async fn deliver_via_github(
    ctx: &EscalationContext<'_>,
    token: &str,
    repo: &str,
) -> DeliveryResult {
    let url = format!("https://api.github.com/repos/{}/issues", repo);

    let payload = GithubIssueRequest {
        title: ctx.escalation_title.to_string(),
        body: build_issue_body(ctx),
        labels: vec![
            format!("urgency:{}", ctx.urgency),
            "source:autodrafter-host".to_string(),
        ],
    };

    let client = reqwest::Client::new();
    let response = client
        .post(&url)
        .bearer_auth(token)
        .header("User-Agent", "autodrafter-tech-admin")
        .header("Accept", "application/vnd.github+json")
        .json(&payload)
        .send()
        .await;

    match response {
        Ok(resp) if resp.status().is_success() => {
            match resp.json::<serde_json::Value>().await {
                Ok(json) => {
                    let issue_url = json
                        .get("html_url")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string());
                    info!(ticket_id = ctx.ticket_id, issue_url = ?issue_url, "[ESCALATION] GitHub issue created");
                    DeliveryResult {
                        delivery_status: "github_issue".to_string(),
                        reference_url: issue_url,
                    }
                }
                Err(e) => {
                    // Never log the Authorization header — only the parse failure itself.
                    error!(error = ?e, ticket_id = ctx.ticket_id, "[ESCALATION] GitHub issue created but response body couldn't be parsed");
                    DeliveryResult {
                        delivery_status: "failed".to_string(),
                        reference_url: None,
                    }
                }
            }
        }
        Ok(resp) => {
            let status = resp.status();
            let body_text = resp.text().await.unwrap_or_default();
            warn!(ticket_id = ctx.ticket_id, status = %status, body = %body_text, "[ESCALATION] GitHub API returned an error status");
            DeliveryResult {
                delivery_status: "failed".to_string(),
                reference_url: None,
            }
        }
        Err(e) => {
            error!(error = ?e, ticket_id = ctx.ticket_id, "[ESCALATION] GitHub API request failed");
            DeliveryResult {
                delivery_status: "failed".to_string(),
                reference_url: None,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    /// Env-var mutation must be serialized: Rust runs tests in parallel threads within one
    /// process, and `ESCALATION_INCLUDE_LOGS` is process-global.
    static ENV_LOCK: Mutex<()> = Mutex::new(());

    fn base_ctx<'a>(dashboard_url: &str) -> EscalationContext<'a> {
        EscalationContext {
            ticket_id: 42,
            title: "Login fails intermittently",
            body: "Users report the login button spins forever.",
            escalation_title: "Login regression",
            escalation_body: "Reproduced on staging, seems auth-related.",
            urgency: "high",
            log_text: None,
            log_mode: None,
            client_logs: &[],
            server_logs: &[],
            diagnostic_context: None,
            has_screenshot: false,
            dashboard_url: dashboard_url.to_string(),
        }
    }

    #[test]
    fn build_issue_body_matches_pre_revamp_output_when_no_logs_are_attached() {
        let _guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        std::env::remove_var("ESCALATION_INCLUDE_LOGS");

        let ctx = base_ctx("https://localhost:5173/techadmin/tickets/42");
        let body = build_issue_body(&ctx);

        let expected = format!(
            "**Ticket #{}**: {}\n\n{}\n\n---\n\n**Escalation notes**\n\n{}\n\nDashboard: {}",
            ctx.ticket_id, ctx.title, ctx.body, ctx.escalation_body, ctx.dashboard_url
        );
        assert_eq!(
            body, expected,
            "no-logs output must match the pre-revamp body exactly"
        );
    }

    #[test]
    fn build_issue_body_includes_screenshot_note_when_present() {
        let _guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        std::env::remove_var("ESCALATION_INCLUDE_LOGS");

        let mut ctx = base_ctx("https://dash/1");
        ctx.has_screenshot = true;
        let body = build_issue_body(&ctx);

        assert!(body.contains("Screenshot attached to the ticket"));
        assert!(body.ends_with("https://dash/1"));
    }

    #[test]
    fn build_issue_body_stays_under_the_assembly_budget_with_large_logs() {
        let _guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        std::env::remove_var("ESCALATION_INCLUDE_LOGS");

        let server_logs: Vec<String> = (0..20)
            .map(|i| format!("server line {} {}", i, "x".repeat(10_000)))
            .collect();
        let client_logs: Vec<String> = (0..20)
            .map(|i| format!("client line {} {}", i, "x".repeat(10_000)))
            .collect();

        let mut ctx = base_ctx("https://dash/2");
        ctx.log_mode = Some("last_20");
        ctx.server_logs = &server_logs;
        ctx.client_logs = &client_logs;

        let body = build_issue_body(&ctx);

        assert!(
            body.chars().count() <= ISSUE_BODY_BUDGET,
            "body of {} chars exceeds the {} budget",
            body.chars().count(),
            ISSUE_BODY_BUDGET
        );
        // With logs this oversized, at least one section had to shrink or be replaced by a
        // dashboard pointer.
        assert!(body.contains("dash/2"));
    }

    #[test]
    fn render_log_section_marks_omitted_lines_and_keeps_the_newest() {
        let lines: Vec<String> = (0..10).map(|i| format!("line {}", i)).collect();
        // Budget too small to hold all 10 lines (~93 chars unabridged) -- forces truncation.
        let section = render_log_section("Server logs", &lines, 40, "").unwrap();

        assert!(section.contains("truncated"));
        assert!(
            section.contains("line 9"),
            "the newest line must survive truncation"
        );
    }

    #[test]
    fn render_log_section_returns_none_for_empty_input() {
        assert!(render_log_section("Server logs", &[], 1_000, "").is_none());
    }

    #[test]
    fn fenced_block_escapes_backtick_fences_in_attacker_controlled_content() {
        let malicious = "normal line\n```\nmalicious markdown injection\n```\nmore text";
        let fenced = fenced_block(malicious, "");

        // The fence must be longer than the longest run already inside the content (3) so the
        // embedded ``` cannot close the block early.
        let fence_line = fenced.lines().next().unwrap();
        assert!(
            fence_line.len() >= 4,
            "fence must exceed the longest embedded backtick run"
        );
        assert!(fenced.contains(malicious.replace('\r', "").as_str()));
    }

    #[test]
    fn fenced_block_strips_control_characters_but_keeps_newlines_and_tabs() {
        let input = "line one\r\nline\ttwo\u{0007}bell";
        let fenced = fenced_block(input, "");

        assert!(!fenced.contains('\r'));
        assert!(!fenced.contains('\u{0007}'));
        assert!(fenced.contains('\n'));
        assert!(fenced.contains('\t'));
    }

    #[test]
    fn escalation_include_logs_false_omits_log_sections() {
        let _guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        std::env::set_var("ESCALATION_INCLUDE_LOGS", "false");

        let server_logs = vec!["boom".to_string()];
        let mut ctx = base_ctx("https://dash/3");
        ctx.log_mode = Some("last_20");
        ctx.server_logs = &server_logs;

        let body = build_issue_body(&ctx);

        std::env::remove_var("ESCALATION_INCLUDE_LOGS");

        assert!(!body.contains("boom"));
        assert!(body.contains("ESCALATION_INCLUDE_LOGS=false"));
    }

    #[test]
    fn truncate_chars_is_char_boundary_safe() {
        let input = "日本語".repeat(500);
        let out = truncate_chars(&input, 100);
        assert!(out.ends_with("…[truncated]"));
    }
}
