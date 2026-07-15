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
/// full `TicketItem` struct/DB row shape from this service module.
pub struct EscalationContext<'a> {
    pub ticket_id: i64,
    pub title: &'a str,
    pub body: &'a str,
    pub escalation_title: &'a str,
    pub escalation_body: &'a str,
    pub urgency: &'a str,
    pub log_text: Option<&'a str>,
    pub has_screenshot: bool,
    pub dashboard_url: String,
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

fn build_issue_body(ctx: &EscalationContext<'_>) -> String {
    let mut body = format!(
        "**Ticket #{}**: {}\n\n{}\n\n---\n\n**Escalation notes**\n\n{}\n\nDashboard: {}",
        ctx.ticket_id, ctx.title, ctx.body, ctx.escalation_body, ctx.dashboard_url
    );

    if let Some(log) = ctx.log_text {
        body.push_str(&format!("\n\n**Log**\n```\n{}\n```", log));
    }

    // GitHub's issue renderer doesn't reliably support data: URI images — link back to the
    // ticket detail view instead of trying to embed the screenshot.
    if ctx.has_screenshot {
        body.push_str(&format!(
            "\n\nScreenshot attached to the ticket — view at {}",
            ctx.dashboard_url
        ));
    }

    body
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
