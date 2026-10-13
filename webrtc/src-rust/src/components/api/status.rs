//! `GET /api/status`: the public service status the `/status` page renders. Current state per
//! component, an overall state, 90 days of daily sample counts per component, and the latest
//! incidents. Open on purpose, like `/api/version`: the page has to work when sign-in is the
//! thing that is broken. It exposes probe results and nothing about users.
//!
//! Everything is computed from `service_status_samples`, written by `services::status_monitor`.

use std::collections::HashMap;

use actix_web::{web, HttpResponse};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde::Serialize;
use tracing::error;

use crate::components::errors::ApiError;
use crate::components::services::status_monitor::COMPONENTS;

const HISTORY_DAYS: i64 = 90;
/// Three missed probes. Past this the last sample says nothing about now, so the component
/// reads "unknown" instead of a stale "up".
const STALE_AFTER_SECS: i64 = 180;

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.route("/status", web::get().to(get_status));
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DayUptime {
    pub date: NaiveDate,
    pub up: i64,
    pub degraded: i64,
    pub down: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComponentStatus {
    pub key: String,
    pub name: String,
    /// "up" | "degraded" | "down" | "unknown"
    pub status: String,
    pub latency_ms: Option<i32>,
    pub detail: Option<String>,
    pub checked_at: Option<DateTime<Utc>>,
    /// Percentage of samples in the window that were not down; None with no samples at all.
    pub uptime_percent: Option<f64>,
    pub days: Vec<DayUptime>,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Incident {
    pub id: i64,
    pub title: String,
    pub body: String,
    pub impact: String,
    pub state: String,
    pub component: Option<String>,
    pub started_at: DateTime<Utc>,
    pub resolved_at: Option<DateTime<Utc>>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusResponse {
    /// "operational" | "degraded" | "partial_outage" | "major_outage" | "unknown"
    pub overall: String,
    pub generated_at: DateTime<Utc>,
    pub components: Vec<ComponentStatus>,
    pub incidents: Vec<Incident>,
}

/// Down beats degraded beats up. Every component down is a major outage; unknown components
/// are ignored unless nothing is known at all.
pub fn overall_status(statuses: &[&str]) -> &'static str {
    let known: Vec<&str> = statuses
        .iter()
        .copied()
        .filter(|s| *s != "unknown")
        .collect();
    if known.is_empty() {
        "unknown"
    } else if known.iter().all(|s| *s == "down") {
        "major_outage"
    } else if known.contains(&"down") {
        "partial_outage"
    } else if known.contains(&"degraded") {
        "degraded"
    } else {
        "operational"
    }
}

fn db_error(e: sqlx::Error) -> ApiError {
    error!(err = ?e, "[status] query failed");
    ApiError::ServiceUnavailable("Status history unavailable".to_string())
}

/// `GET /api/status`. When the user reports "the status page shows nothing" or "every bar is
/// grey", either the monitor has not run yet or migration 089 has not been applied.
pub async fn get_status(pool: web::Data<sqlx::PgPool>) -> Result<HttpResponse, ApiError> {
    let pool = pool.get_ref();
    let now = Utc::now();

    let latest: Vec<(String, String, Option<i32>, Option<String>, DateTime<Utc>)> = sqlx::query_as(
        "SELECT DISTINCT ON (component) component, status, latency_ms, detail, checked_at \
         FROM service_status_samples \
         WHERE checked_at >= now() - interval '1 day' \
         ORDER BY component, checked_at DESC",
    )
    .fetch_all(pool)
    .await
    .map_err(db_error)?;

    let daily: Vec<(String, NaiveDate, i64, i64, i64)> = sqlx::query_as(
        "SELECT component, (checked_at AT TIME ZONE 'UTC')::date AS day, \
                count(*) FILTER (WHERE status = 'up'), \
                count(*) FILTER (WHERE status = 'degraded'), \
                count(*) FILTER (WHERE status = 'down') \
         FROM service_status_samples \
         WHERE checked_at >= (now() AT TIME ZONE 'UTC')::date - ($1::int - 1) \
         GROUP BY 1, 2",
    )
    .bind(HISTORY_DAYS as i32)
    .fetch_all(pool)
    .await
    .map_err(db_error)?;

    let incidents: Vec<Incident> = sqlx::query_as(
        "SELECT id, title, body, impact, state, component, started_at, resolved_at, updated_at \
         FROM service_incidents \
         WHERE resolved_at IS NULL OR started_at >= now() - interval '90 days' \
         ORDER BY (resolved_at IS NULL) DESC, started_at DESC \
         LIMIT 10",
    )
    .fetch_all(pool)
    .await
    .map_err(db_error)?;

    let mut latest_by: HashMap<String, (String, Option<i32>, Option<String>, DateTime<Utc>)> =
        latest
            .into_iter()
            .map(|(c, s, l, d, t)| (c, (s, l, d, t)))
            .collect();
    let mut daily_by: HashMap<(String, NaiveDate), (i64, i64, i64)> = HashMap::new();
    for (c, day, up, degraded, down) in daily {
        daily_by.insert((c, day), (up, degraded, down));
    }

    let today = now.date_naive();
    let components: Vec<ComponentStatus> = COMPONENTS
        .iter()
        .map(|(key, name)| {
            let days: Vec<DayUptime> = (0..HISTORY_DAYS)
                .rev()
                .map(|back| {
                    let date = today - Duration::days(back);
                    let (up, degraded, down) = daily_by
                        .get(&(key.to_string(), date))
                        .copied()
                        .unwrap_or((0, 0, 0));
                    DayUptime {
                        date,
                        up,
                        degraded,
                        down,
                    }
                })
                .collect();
            let total: i64 = days.iter().map(|d| d.up + d.degraded + d.down).sum();
            let down: i64 = days.iter().map(|d| d.down).sum();
            let uptime_percent = (total > 0)
                .then(|| ((total - down) as f64 / total as f64 * 10000.0).round() / 100.0);

            let (status, latency_ms, detail, checked_at) = match latest_by.remove(*key) {
                Some((s, l, d, t)) if (now - t).num_seconds() <= STALE_AFTER_SECS => {
                    (s, l, d, Some(t))
                }
                Some((_, l, d, t)) => ("unknown".to_string(), l, d, Some(t)),
                None => ("unknown".to_string(), None, None, None),
            };
            let detail = public_detail(key, &status, detail);
            ComponentStatus {
                key: key.to_string(),
                name: name.to_string(),
                status,
                latency_ms,
                detail,
                checked_at,
                uptime_percent,
                days,
            }
        })
        .collect();

    let statuses: Vec<&str> = components.iter().map(|c| c.status.as_str()).collect();
    let overall = overall_status(&statuses).to_string();

    Ok(HttpResponse::Ok()
        // The page polls; one probe a minute means anything fresher than this is wasted work.
        .insert_header(("Cache-Control", "public, max-age=30"))
        .json(StatusResponse {
            overall,
            generated_at: now,
            components,
            incidents,
        }))
}

/// What the public page may say about a component. The stored detail is the raw probe error,
/// which names internal hosts and ports; that stays in the table for operators, and the page
/// says what a user would notice instead. Relay URLs are public, so their detail is kept.
fn public_detail(key: &str, status: &str, detail: Option<String>) -> Option<String> {
    if status == "up" || status == "unknown" {
        return if key == "relays" { detail } else { None };
    }
    let down = status == "down";
    Some(match key {
        "relays" => return detail,
        "api" if down => "Signing in and loading data are failing.".to_string(),
        "api" => "Signing in and loading data may be slow.".to_string(),
        "video"
            if detail
                .as_deref()
                .is_some_and(|d| d.starts_with("shared documents")) =>
        {
            "Calls connect, but shared notes during a call may not load.".to_string()
        }
        "video" if down => "Video consultations cannot connect right now.".to_string(),
        "video" => "Video consultations may be slow to connect.".to_string(),
        "storage" if down => "Sending files in chat is failing.".to_string(),
        "storage" => "Sending files in chat may be slow.".to_string(),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::overall_status;

    #[test]
    fn overall_reflects_the_worst_known_component() {
        assert_eq!(overall_status(&["up", "up"]), "operational");
        assert_eq!(overall_status(&["up", "degraded"]), "degraded");
        assert_eq!(
            overall_status(&["up", "down", "degraded"]),
            "partial_outage"
        );
        assert_eq!(overall_status(&["down", "down"]), "major_outage");
        assert_eq!(overall_status(&["up", "unknown"]), "operational");
        assert_eq!(overall_status(&["unknown"]), "unknown");
    }

    #[test]
    fn public_detail_never_shows_internal_hosts() {
        let raw = Some(
            "shared documents unreachable: error sending request for url (http://yjs:1234/)"
                .to_string(),
        );
        let shown = super::public_detail("video", "degraded", raw).unwrap();
        assert!(!shown.contains("http") && !shown.contains("1234"));
        assert_eq!(super::public_detail("api", "up", Some("x".into())), None);
        let relays = Some("4/5 relays reachable; unreachable: wss://relay.example".to_string());
        assert_eq!(
            super::public_detail("relays", "degraded", relays.clone()),
            relays
        );
    }
}
