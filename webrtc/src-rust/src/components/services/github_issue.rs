//! Files a GitHub issue per support ticket. Superseded the old maintainer-only escalation
//! flow (`EscalationContext`/`deliver_escalation`) when the Tech Admin role and its in-platform
//! ticket board were removed (issue #272 / AD-100) -- GitHub is now the only place tickets are
//! worked, and every ticket gets an issue, not just ones a human chose to escalate.
//!
//! This module only builds the request and talks to the GitHub API; the outbox worker
//! (`services::github_issue_outbox`) owns polling, retry/backoff bookkeeping, and writing the
//! result back to `support_tickets`.

use serde::Serialize;
use tracing::{error, info, warn};

/// A successfully filed GitHub issue.
pub struct CreatedIssue {
    pub html_url: String,
    pub number: i64,
}

/// Whether a failed delivery is worth retrying. A bad token or nonexistent repo will never
/// succeed no matter how many times the outbox worker retries it, and retrying those is a
/// rate-limit hazard rather than a resilience win.
pub enum IssueError {
    /// Transient — rate limited, a 5xx, or the request never reached GitHub at all.
    Retryable(String),
    /// The config or request itself is wrong; retrying changes nothing.
    Permanent(String),
}

/// Resolved GitHub config: where to file issues, and with what credential.
#[derive(Clone)]
pub struct GithubConfig {
    token: String,
    repo_slug: String,
}

/// Reads `HOST_GITHUB_TOKEN` + `HOST_GITHUB_REPO_URL`. Falls back to the older
/// `MAINTAINER_GITHUB_TOKEN` (with a one-line deprecation warning) if `HOST_GITHUB_TOKEN` is
/// unset, so an already-deployed `.env` from before this rename keeps working for one release.
/// Returns `None` if no usable token+repo pair is configured — the outbox worker treats that as
/// "disabled", the same non-fatal-missing-config pattern as `SCREENING_MODEL_DIR`.
pub fn github_config_from_env() -> Option<GithubConfig> {
    let token = std::env::var("HOST_GITHUB_TOKEN")
        .ok()
        .filter(|t| !t.is_empty())
        .or_else(|| {
            let legacy = std::env::var("MAINTAINER_GITHUB_TOKEN")
                .ok()
                .filter(|t| !t.is_empty());
            if legacy.is_some() {
                warn!(
                    "[github_issue] MAINTAINER_GITHUB_TOKEN is deprecated -- rename it to \
                     HOST_GITHUB_TOKEN. Support for the old name will be removed in a future release."
                );
            }
            legacy
        })?;

    let repo_raw = std::env::var("HOST_GITHUB_REPO_URL")
        .ok()
        .filter(|r| !r.is_empty())?;
    let repo_slug = parse_repo_slug(&repo_raw)?;

    Some(GithubConfig { token, repo_slug })
}

/// Builds a `GithubConfig` from a decrypted token + raw repo URL/slug -- used by
/// `services::host_github_config_cache` to build the Host's own config from
/// `host_github_config`, the same validation (`parse_repo_slug`) as the env-var path applies.
/// Returns `None` if either half is missing/empty or the repo URL doesn't parse.
pub fn github_config_from_row(repo_url: &str, token: &str) -> Option<GithubConfig> {
    if token.is_empty() || repo_url.is_empty() {
        return None;
    }
    let repo_slug = parse_repo_slug(repo_url)?;
    Some(GithubConfig {
        token: token.to_string(),
        repo_slug,
    })
}

/// Extracts an `owner/repo` slug from any of the forms an operator is likely to paste:
/// a bare slug, a full `https://github.com/owner/repo` URL (with or without a trailing slash
/// or a `.git` suffix). Returns `None` for anything else rather than guessing -- a silently
/// wrong repo slug means every ticket fails to file with a confusing 404.
pub fn parse_repo_slug(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    let after_host = trimmed
        .strip_prefix("https://github.com/")
        .or_else(|| trimmed.strip_prefix("http://github.com/"))
        .or_else(|| trimmed.strip_prefix("github.com/"))
        .unwrap_or(trimmed);
    let slug = after_host.strip_suffix(".git").unwrap_or(after_host);

    let mut parts = slug.split('/').filter(|s| !s.is_empty());
    let owner = parts.next()?;
    let repo = parts.next()?;
    if parts.next().is_some() {
        return None; // extra path segments -- not a bare owner/repo
    }
    Some(format!("{owner}/{repo}"))
}

/// Minimal view of a ticket needed to build a GitHub issue -- avoids depending on the full
/// `TicketItem` struct/DB row shape from this module. Log lines are handed in already rendered
/// (`render_attached_logs` below) and redacted (`services::log_ring_buffer`'s redaction on the
/// server side) -- this module only assembles and budgets them.
pub struct TicketIssueContext<'a> {
    pub ticket_id: i64,
    pub title: &'a str,
    pub body: &'a str,
    pub severity: &'a str,
    pub reporter_role: &'a str,
    /// Which repo this issue is being filed to: "maintainer" | "host". Only affects labeling
    /// (`labels_for`) -- the repo/credential themselves are decided by the caller, which picks
    /// the matching `GithubConfig` before calling `create_issue`.
    pub target_repo: &'a str,
    pub created_at: chrono::DateTime<chrono::Utc>,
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
}

/// GitHub rejects issue bodies over 65,536 characters with a 422.
const GITHUB_BODY_HARD_LIMIT: usize = 65_536;
/// Assembly budget, with headroom below the hard limit for newline normalization on GitHub's
/// side and the fact that the limit is enforced in characters, not bytes.
const ISSUE_BODY_BUDGET: usize = 60_000;
/// Cap on the ticket body field (an unbounded TEXT column).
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
/// ``` cannot break out of the fence and inject markdown into the issue. Also strips `\r` and
/// ASCII control characters other than `\n`/`\t`, which have no legitimate place in a rendered
/// log line and can otherwise corrupt the issue body's layout.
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
/// "omitted" note instead of dropping the section silently.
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

/// Appends `section` to `body` if it fits the remaining global budget (`ISSUE_BODY_BUDGET`
/// minus what's already been written); otherwise appends a one-line "omitted" note instead of
/// silently dropping the section. Mutates `body` in place, since assembly order matters and
/// every section needs the *current* running length.
fn append_section(body: &mut String, heading: &str, section: Option<String>) {
    let Some(section) = section else { return };

    let remaining = ISSUE_BODY_BUDGET.saturating_sub(body.chars().count());
    // However many lines survived the render pass, if the whole rendered section can't even
    // fit what's left of the budget, don't emit a half-cut fence -- note that it was omitted.
    if section.chars().count() + 4 <= remaining {
        body.push_str("\n\n");
        body.push_str(&section);
    } else if remaining > heading.len() + 40 {
        body.push_str(&format!(
            "\n\n_{heading} omitted — issue body budget exhausted_"
        ));
    }
    // else: not even the note fits: the final truncate_chars safety net in build_issue_body
    // will cut the body cleanly regardless.
}

/// Assembles the GitHub issue body. Priority order, each appended only while the remaining
/// global budget allows it: header/ticket body (always) -> server logs -> client logs -> legacy
/// log_text -> diagnostic_context -> screenshot note.
///
/// The header names the ticket id -- the traceability link back to `support_tickets.id`
/// requested by issue #272's acceptance criteria (the row also stores `github_issue_url`, so
/// the join works in both directions).
fn build_issue_body(ctx: &TicketIssueContext<'_>) -> String {
    let ticket_body = truncate_chars(ctx.body, NARRATIVE_FIELD_BUDGET);

    let mut body = format!(
        "**MIL - Online support ticket #{}** — severity `{}`, reported by `{}` at {}\n\n{}",
        ctx.ticket_id,
        ctx.severity,
        ctx.reporter_role,
        ctx.created_at.to_rfc3339(),
        ticket_body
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
        append_section(
            &mut body,
            &server_label,
            render_log_section(&server_label, ctx.server_logs, LOG_SECTION_BUDGET, ""),
        );
        append_section(
            &mut body,
            &client_label,
            render_log_section(&client_label, ctx.client_logs, LOG_SECTION_BUDGET, ""),
        );
        if let Some(log) = ctx.log_text {
            append_section(
                &mut body,
                "Log (legacy)",
                Some(format!(
                    "**Log (legacy)**\n{}",
                    fenced_block(&truncate_chars(log, LOG_SECTION_BUDGET), "")
                )),
            );
        }
        if let Some(diag) = ctx.diagnostic_context {
            let rendered = serde_json::to_string_pretty(diag).unwrap_or_else(|_| diag.to_string());
            let rendered = truncate_chars(&rendered, DIAGNOSTIC_CONTEXT_BUDGET);
            append_section(
                &mut body,
                "Diagnostic context",
                Some(format!(
                    "<details><summary>Diagnostic context</summary>\n\n{}\n\n</details>",
                    fenced_block(&rendered, "json")
                )),
            );
        }
    } else if ctx.log_mode.is_some() || !ctx.server_logs.is_empty() || !ctx.client_logs.is_empty() {
        body.push_str("\n\n_Logs omitted (ESCALATION_INCLUDE_LOGS=false)_");
    }

    // GitHub's issue renderer doesn't reliably support data: URI images — note it instead of
    // trying to embed the screenshot.
    if ctx.has_screenshot {
        body.push_str(&format!(
            "\n\nScreenshot attached to support ticket #{} (not embedded here — GitHub does not \
             render data: URIs)",
            ctx.ticket_id
        ));
    }

    // Final safety net: no assembly bug above can produce a body over GitHub's hard limit.
    truncate_chars(&body, ISSUE_BODY_BUDGET.min(GITHUB_BODY_HARD_LIMIT))
}

/// Whether the issue body should ship any log content at all. Operator kill switch — defaults
/// to on. Set `ESCALATION_INCLUDE_LOGS=false` to stop logs leaving the box entirely; sections
/// collapse to a one-line "omitted" note instead.
fn include_logs_enabled() -> bool {
    std::env::var("ESCALATION_INCLUDE_LOGS")
        .map(|v| v != "false")
        .unwrap_or(true)
}

/// Labels to attach to a filed issue. Pure and unit-tested so an unvalidated string never
/// reaches a label sent to a third party -- `severity` is already checked against
/// `VALID_SEVERITIES` at ticket creation, and this function trusts that invariant rather than
/// re-validating it.
pub fn labels_for(
    severity: &str,
    reporter_role: &str,
    has_server_logs: bool,
    target_repo: &str,
) -> Vec<String> {
    let mut labels = vec![severity.to_string()];
    labels.push(if severity == "wishlist" {
        "feature-request".to_string()
    } else {
        "bug".to_string()
    });
    if has_server_logs {
        labels.push("server".to_string());
    }
    if matches!(reporter_role, "client" | "lawyer") {
        labels.push("client-reported".to_string());
    }
    labels.push("autodrafter-host".to_string());
    labels.push(format!("target:{target_repo}"));
    labels
}

/// Flattens an `attached_logs` envelope (`{ mode, collected_at, client: [...], server: [...] }`)
/// into rendered, GitHub-ready lines. Returns `(mode, client_lines, server_lines)`.
///
/// Tolerant of `None` and of malformed/legacy shapes -- anything that doesn't parse as expected
/// yields empty vectors rather than an error. A broken log payload must never block filing an
/// issue.
pub fn render_attached_logs(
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

#[derive(Serialize)]
struct GithubIssueRequest {
    title: String,
    body: String,
    labels: Vec<String>,
}

/// Files a GitHub issue for `ctx`. Never called for its side effects alone — the outbox worker
/// owns deciding whether a failure is worth retrying (`IssueError`) and writing the outcome
/// back to the ticket row.
pub async fn create_issue(
    cfg: &GithubConfig,
    ctx: &TicketIssueContext<'_>,
) -> Result<CreatedIssue, IssueError> {
    let url = format!("https://api.github.com/repos/{}/issues", cfg.repo_slug);
    let has_server_logs = !ctx.server_logs.is_empty();

    let payload = GithubIssueRequest {
        title: format!(
            "[{}] {}",
            ctx.severity,
            truncate_chars(ctx.title, 200) // GitHub titles cap around 256 chars; leave headroom
        ),
        body: build_issue_body(ctx),
        labels: labels_for(
            ctx.severity,
            ctx.reporter_role,
            has_server_logs,
            ctx.target_repo,
        ),
    };

    let client = reqwest::Client::new();
    let response = client
        .post(&url)
        .bearer_auth(&cfg.token)
        .header("User-Agent", "autodrafter-host")
        .header("Accept", "application/vnd.github+json")
        .json(&payload)
        .send()
        .await;

    match response {
        Ok(resp) if resp.status().is_success() => match resp.json::<serde_json::Value>().await {
            Ok(json) => {
                let html_url = json.get("html_url").and_then(|v| v.as_str());
                let number = json.get("number").and_then(|v| v.as_i64());
                match (html_url, number) {
                    (Some(html_url), Some(number)) => {
                        info!(
                            ticket_id = ctx.ticket_id,
                            issue_url = html_url,
                            "[github_issue] issue created"
                        );
                        Ok(CreatedIssue {
                            html_url: html_url.to_string(),
                            number,
                        })
                    }
                    _ => {
                        error!(
                            ticket_id = ctx.ticket_id,
                            "[github_issue] response missing html_url/number"
                        );
                        Err(IssueError::Retryable(
                            "GitHub response missing html_url/number".into(),
                        ))
                    }
                }
            }
            Err(e) => {
                // Never log the Authorization header — only the parse failure itself.
                error!(error = ?e, ticket_id = ctx.ticket_id, "[github_issue] issue created but response body couldn't be parsed");
                Err(IssueError::Retryable(
                    "issue created but response body unparseable".into(),
                ))
            }
        },
        Ok(resp) => {
            let status = resp.status();
            let body_text = resp.text().await.unwrap_or_default();
            warn!(ticket_id = ctx.ticket_id, status = %status, body = %body_text, "[github_issue] GitHub API returned an error status");
            let message = format!("GitHub API returned {status}: {body_text}");
            if matches!(status.as_u16(), 401 | 403 | 404 | 422) {
                Err(IssueError::Permanent(message))
            } else {
                Err(IssueError::Retryable(message))
            }
        }
        Err(e) => {
            error!(error = ?e, ticket_id = ctx.ticket_id, "[github_issue] GitHub API request failed");
            Err(IssueError::Retryable(format!("request failed: {e}")))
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

    fn base_ctx<'a>() -> TicketIssueContext<'a> {
        TicketIssueContext {
            ticket_id: 42,
            title: "Login fails intermittently",
            body: "Users report the login button spins forever.",
            severity: "serious",
            reporter_role: "client",
            target_repo: "maintainer",
            created_at: chrono::DateTime::parse_from_rfc3339("2026-08-11T00:00:00Z")
                .unwrap()
                .with_timezone(&chrono::Utc),
            log_text: None,
            log_mode: None,
            client_logs: &[],
            server_logs: &[],
            diagnostic_context: None,
            has_screenshot: false,
        }
    }

    #[test]
    fn build_issue_body_includes_ticket_id_and_severity_header() {
        let _guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        std::env::remove_var("ESCALATION_INCLUDE_LOGS");

        let ctx = base_ctx();
        let body = build_issue_body(&ctx);

        assert!(body.contains("support ticket #42"));
        assert!(body.contains("`serious`"));
        assert!(body.contains("`client`"));
        assert!(body.contains(ctx.body));
    }

    #[test]
    fn build_issue_body_includes_screenshot_note_when_present() {
        let _guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        std::env::remove_var("ESCALATION_INCLUDE_LOGS");

        let mut ctx = base_ctx();
        ctx.has_screenshot = true;
        let body = build_issue_body(&ctx);

        assert!(body.contains("Screenshot attached to support ticket #42"));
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

        let mut ctx = base_ctx();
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
        let mut ctx = base_ctx();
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

    #[test]
    fn parse_repo_slug_accepts_bare_slug() {
        assert_eq!(parse_repo_slug("owner/repo").as_deref(), Some("owner/repo"));
    }

    #[test]
    fn parse_repo_slug_accepts_https_url() {
        assert_eq!(
            parse_repo_slug("https://github.com/owner/repo").as_deref(),
            Some("owner/repo")
        );
    }

    #[test]
    fn parse_repo_slug_accepts_git_suffix() {
        assert_eq!(
            parse_repo_slug("https://github.com/owner/repo.git").as_deref(),
            Some("owner/repo")
        );
    }

    #[test]
    fn parse_repo_slug_accepts_trailing_slash() {
        assert_eq!(
            parse_repo_slug("https://github.com/owner/repo/").as_deref(),
            Some("owner/repo")
        );
    }

    #[test]
    fn parse_repo_slug_rejects_extra_path_segments() {
        assert_eq!(
            parse_repo_slug("https://github.com/owner/repo/issues"),
            None
        );
    }

    #[test]
    fn parse_repo_slug_rejects_missing_repo() {
        assert_eq!(parse_repo_slug("owner"), None);
    }

    #[test]
    fn labels_for_wishlist_is_feature_request_not_bug() {
        let labels = labels_for("wishlist", "client", false, "maintainer");
        assert!(labels.contains(&"feature-request".to_string()));
        assert!(!labels.contains(&"bug".to_string()));
    }

    #[test]
    fn labels_for_non_wishlist_is_bug() {
        for severity in ["critical", "grave", "serious", "normal", "minor"] {
            let labels = labels_for(severity, "super_admin", false, "maintainer");
            assert!(labels.contains(&"bug".to_string()), "severity {severity}");
            assert!(labels.contains(&severity.to_string()));
        }
    }

    #[test]
    fn labels_for_marks_server_logs_and_client_reported() {
        let labels = labels_for("critical", "lawyer", true, "maintainer");
        assert!(labels.contains(&"server".to_string()));
        assert!(labels.contains(&"client-reported".to_string()));
        assert!(labels.contains(&"autodrafter-host".to_string()));
    }

    #[test]
    fn labels_for_paralegal_is_not_client_reported() {
        let labels = labels_for("normal", "paralegal", false, "maintainer");
        assert!(!labels.contains(&"client-reported".to_string()));
    }

    #[test]
    fn labels_for_includes_target_repo_label() {
        let labels = labels_for("normal", "client", false, "host");
        assert!(labels.contains(&"target:host".to_string()));
    }

    #[test]
    fn github_config_from_row_rejects_empty_token_or_repo() {
        assert!(github_config_from_row("owner/repo", "").is_none());
        assert!(github_config_from_row("", "tok").is_none());
    }

    #[test]
    fn github_config_from_row_accepts_valid_pair() {
        assert!(github_config_from_row("owner/repo", "tok").is_some());
    }
}
