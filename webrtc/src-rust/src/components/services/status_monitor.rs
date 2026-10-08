//! Probes each part of the service every 60 seconds and records whether it is up, degraded or
//! down, with latency, into `service_status_samples`. The public status page
//! (`api::status`, `/status` in the web app) is built entirely from those rows.
//!
//! Each probe is the cheapest thing that proves the component answers, not a full end-to-end
//! test: a database `SELECT 1`, a NIP-11 document from each relay, an HTTP answer from the
//! PeerJS and Yjs signalling servers, and a HEAD on the messaging bucket. A probe that cannot
//! connect, or overruns `PROBE_TIMEOUT`, counts as down; a slow answer counts as degraded.
//!
//! Endpoints are env-configurable because the backend reaches PeerJS and Yjs by their compose
//! service names in deployment, which do not resolve in local dev:
//! `STATUS_RELAYS` (comma-separated), `STATUS_PEERJS_URL`, `STATUS_YJS_URL`.

use std::time::{Duration, Instant};

use tracing::{info, warn};

use super::blossom_store::blob_exists;

const PROBE_INTERVAL: Duration = Duration::from_secs(60);
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
const RETENTION_DAYS: i32 = 90;

/// The same default set the web app reads from (`Utils/NostrUtilsGlobal.ts`), so the page
/// reports the relays users actually depend on.
const DEFAULT_RELAYS: &[&str] = &[
    "wss://relay.damus.io",
    "wss://relay.snort.social",
    "wss://relay.primal.net",
    "wss://nos.lol",
    "wss://relay.nostr.band",
];

/// Display order and labels for the page. The key is what is stored in `component`, so a
/// label can be renamed without orphaning history; a key cannot.
pub const COMPONENTS: &[(&str, &str)] = &[
    ("api", "API and sign-in"),
    ("video", "Video consultations"),
    ("storage", "Chat attachments"),
    ("relays", "Nostr relays"),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Health {
    Up,
    Degraded,
    Down,
}

impl Health {
    pub fn as_str(self) -> &'static str {
        match self {
            Health::Up => "up",
            Health::Degraded => "degraded",
            Health::Down => "down",
        }
    }
}

struct Sample {
    component: &'static str,
    status: Health,
    latency_ms: Option<i32>,
    detail: Option<String>,
}

/// Up when it answered within `slow_ms`, degraded when it answered slower than that.
fn by_latency(elapsed: Duration, slow_ms: u128) -> Health {
    if elapsed.as_millis() > slow_ms {
        Health::Degraded
    } else {
        Health::Up
    }
}

/// Up while three in five answer, down when none do, degraded between. A message needs one
/// relay both sides share, so a dead relay is lost redundancy, not lost service; counting
/// it as degraded kept the page amber for weeks over one relay that had gone for good.
pub fn relay_health(reachable: usize, total: usize) -> Health {
    if total == 0 || reachable * 5 >= total * 3 {
        Health::Up
    } else if reachable == 0 {
        Health::Down
    } else {
        Health::Degraded
    }
}

fn env_list(key: &str) -> Option<Vec<String>> {
    let raw = std::env::var(key).ok()?;
    let list: Vec<String> = raw
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    (!list.is_empty()).then_some(list)
}

fn env_or(key: &str, default: &str) -> String {
    std::env::var(key)
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| default.to_string())
}

/// NIP-11 is served over HTTP on the relay's own URL, so this needs no websocket client.
pub fn relay_info_url(relay: &str) -> String {
    if let Some(rest) = relay.strip_prefix("wss://") {
        format!("https://{rest}")
    } else if let Some(rest) = relay.strip_prefix("ws://") {
        format!("http://{rest}")
    } else {
        relay.to_string()
    }
}

async fn probe_api(pool: &sqlx::PgPool) -> Sample {
    let start = Instant::now();
    let result = tokio::time::timeout(PROBE_TIMEOUT, sqlx::query("SELECT 1").execute(pool)).await;
    let elapsed = start.elapsed();
    let (status, detail) = match result {
        Ok(Ok(_)) => (by_latency(elapsed, 1000), None),
        Ok(Err(e)) => (Health::Down, Some(format!("database error: {e}"))),
        Err(_) => (Health::Down, Some("database timed out".to_string())),
    };
    Sample {
        component: "api",
        status,
        latency_ms: Some(elapsed.as_millis() as i32),
        detail,
    }
}

/// Any HTTP answer at all means the server is listening; only a connect failure or timeout is
/// down. PeerJS and Yjs both answer plain GETs with non-200 codes on some paths.
async fn http_alive(client: &reqwest::Client, url: &str) -> Result<Duration, String> {
    let start = Instant::now();
    client
        .get(url)
        .send()
        .await
        .map(|_| start.elapsed())
        .map_err(|e| e.to_string())
}

async fn probe_video(client: &reqwest::Client) -> Sample {
    let peerjs = env_or("STATUS_PEERJS_URL", "http://peerjs:9000/peerjs");
    let yjs = env_or("STATUS_YJS_URL", "http://yjs:1234/");
    let (peer, docs) = tokio::join!(http_alive(client, &peerjs), http_alive(client, &yjs));
    match (peer, docs) {
        (Ok(p), Ok(d)) => Sample {
            component: "video",
            status: by_latency(p.max(d), 2000),
            latency_ms: Some(p.max(d).as_millis() as i32),
            detail: None,
        },
        // Calls still connect without the shared document, so that alone is degraded.
        (Ok(p), Err(e)) => Sample {
            component: "video",
            status: Health::Degraded,
            latency_ms: Some(p.as_millis() as i32),
            detail: Some(format!("shared documents unreachable: {e}")),
        },
        (Err(e), _) => Sample {
            component: "video",
            status: Health::Down,
            latency_ms: None,
            detail: Some(format!("call signalling unreachable: {e}")),
        },
    }
}

async fn probe_storage() -> Sample {
    let start = Instant::now();
    // A key that never exists: HEAD on it proves the bucket answers without reading a blob.
    let result = tokio::time::timeout(PROBE_TIMEOUT, blob_exists("status-probe")).await;
    let elapsed = start.elapsed();
    let (status, detail) = match result {
        Ok(Ok(_)) => (by_latency(elapsed, 2000), None),
        Ok(Err(e)) => (Health::Down, Some(format!("storage error: {e:?}"))),
        Err(_) => (Health::Down, Some("storage timed out".to_string())),
    };
    Sample {
        component: "storage",
        status,
        latency_ms: Some(elapsed.as_millis() as i32),
        detail,
    }
}

async fn probe_relays(client: &reqwest::Client) -> Sample {
    let relays = env_list("STATUS_RELAYS")
        .unwrap_or_else(|| DEFAULT_RELAYS.iter().map(|s| s.to_string()).collect());
    let checks = relays.iter().map(|relay| async move {
        let start = Instant::now();
        let ok = client
            .get(relay_info_url(relay))
            .header("Accept", "application/nostr+json")
            .send()
            .await
            .map(|r| r.status().is_success())
            .unwrap_or(false);
        (relay.clone(), ok, start.elapsed())
    });
    let results = futures::future::join_all(checks).await;
    let reachable: Vec<_> = results.iter().filter(|(_, ok, _)| *ok).collect();
    let down: Vec<&str> = results
        .iter()
        .filter(|(_, ok, _)| !*ok)
        .map(|(r, _, _)| r.as_str())
        .collect();
    let slowest = reachable.iter().map(|(_, _, d)| *d).max();
    let mut status = relay_health(reachable.len(), results.len());
    if status == Health::Up {
        if let Some(d) = slowest {
            status = by_latency(d, 2000);
        }
    }
    Sample {
        component: "relays",
        status,
        latency_ms: slowest.map(|d| d.as_millis() as i32),
        detail: Some(if down.is_empty() {
            format!("{}/{} relays reachable", reachable.len(), results.len())
        } else {
            format!(
                "{}/{} relays reachable; unreachable: {}",
                reachable.len(),
                results.len(),
                down.join(", ")
            )
        }),
    }
}

/// Consecutive down checks, one a minute, before an incident is opened by itself.
const DOWN_CHECKS_TO_OPEN: usize = 5;

#[derive(Debug, PartialEq)]
pub enum IncidentStep {
    Open,
    Resolve,
    Nothing,
}

/// What to do about a component's automatic incident, from its latest checks (newest first).
///
/// Opens after five minutes down rather than on one failed check, so a blip never posts a
/// public incident; closes on the first check that is not down, so the page stops
/// reporting an outage as soon as the probe sees the part answer again.
pub fn incident_step(recent: &[&str], open: bool) -> IncidentStep {
    if open {
        return match recent.first() {
            Some(&"down") | None => IncidentStep::Nothing,
            Some(_) => IncidentStep::Resolve,
        };
    }
    if recent.len() >= DOWN_CHECKS_TO_OPEN
        && recent[..DOWN_CHECKS_TO_OPEN].iter().all(|s| *s == "down")
    {
        IncidentStep::Open
    } else {
        IncidentStep::Nothing
    }
}

/// The title an automatic incident is posted under. Also how it is found again to resolve,
/// so an incident an operator posted by hand is never closed by the monitor.
pub fn incident_title(component: &str) -> &'static str {
    match component {
        "api" => "Signing in and loading data are failing",
        "video" => "Video consultations cannot connect",
        "storage" => "Sending files in chat is failing",
        "relays" => "Chat messages cannot reach any relay",
        _ => "A service is not responding",
    }
}

/// Opens or resolves the component's automatic incident from its recorded checks.
async fn track_incident(pool: &sqlx::PgPool, component: &str) {
    let title = incident_title(component);
    let recent: Result<Vec<(String,)>, _> = sqlx::query_as(
        "SELECT status FROM service_status_samples WHERE component = $1 \
         ORDER BY checked_at DESC LIMIT $2",
    )
    .bind(component)
    .bind(DOWN_CHECKS_TO_OPEN as i64)
    .fetch_all(pool)
    .await;
    let open: Result<Option<(i64,)>, _> = sqlx::query_as(
        "SELECT id FROM service_incidents \
         WHERE component = $1 AND title = $2 AND resolved_at IS NULL LIMIT 1",
    )
    .bind(component)
    .bind(title)
    .fetch_optional(pool)
    .await;
    let (Ok(recent), Ok(open)) = (recent, open) else {
        warn!(
            component,
            "[status_monitor] could not read checks or incidents"
        );
        return;
    };
    let statuses: Vec<&str> = recent.iter().map(|(s,)| s.as_str()).collect();
    let result = match incident_step(&statuses, open.is_some()) {
        IncidentStep::Open => sqlx::query(
            "INSERT INTO service_incidents (title, body, impact, state, component) \
             VALUES ($1, $2, 'major', 'investigating', $3)",
        )
        .bind(title)
        .bind("Detected automatically after five minutes of failed checks. It closes by itself once the checks pass again.")
        .bind(component)
        .execute(pool)
        .await
        .map(|_| info!(component, "[status_monitor] incident opened")),
        IncidentStep::Resolve => sqlx::query(
            "UPDATE service_incidents SET state = 'resolved', resolved_at = now(), updated_at = now() \
             WHERE id = $1",
        )
        .bind(open.map(|(id,)| id))
        .execute(pool)
        .await
        .map(|_| info!(component, "[status_monitor] incident resolved")),
        IncidentStep::Nothing => Ok(()),
    };
    if let Err(e) = result {
        warn!(component, error = %e, "[status_monitor] incident update failed");
    }
}

async fn record(pool: &sqlx::PgPool, sample: &Sample) {
    let result = sqlx::query(
        "INSERT INTO service_status_samples (component, status, latency_ms, detail) \
         VALUES ($1, $2, $3, $4)",
    )
    .bind(sample.component)
    .bind(sample.status.as_str())
    .bind(sample.latency_ms)
    .bind(sample.detail.as_deref())
    .execute(pool)
    .await;
    if let Err(e) = result {
        warn!(component = sample.component, error = %e, "[status_monitor] failed to record sample");
    }
}

/// Starts the 60-second probe loop. Runs unconditionally: every probe has a default target,
/// and a failed insert (migration 089 not yet applied) is logged, not fatal.
pub fn start_status_monitor(pool: sqlx::PgPool) {
    tokio::spawn(async move {
        let client = match reqwest::Client::builder().timeout(PROBE_TIMEOUT).build() {
            Ok(c) => c,
            Err(e) => {
                warn!(error = %e, "[status_monitor] could not build HTTP client; not starting");
                return;
            }
        };
        info!(
            "[status_monitor] worker started (interval={}s)",
            PROBE_INTERVAL.as_secs()
        );
        let mut interval = tokio::time::interval(PROBE_INTERVAL);
        let mut ticks: u64 = 0;
        loop {
            interval.tick().await;
            let (api, video, storage, relays) = tokio::join!(
                probe_api(&pool),
                probe_video(&client),
                probe_storage(),
                probe_relays(&client)
            );
            for sample in [&api, &video, &storage, &relays] {
                record(&pool, sample).await;
                track_incident(&pool, sample.component).await;
            }
            // Hourly is plenty: a day's backlog is 5,760 rows.
            if ticks % 60 == 0 {
                let pruned = sqlx::query(
                    "DELETE FROM service_status_samples \
                     WHERE checked_at < now() - make_interval(days => $1)",
                )
                .bind(RETENTION_DAYS)
                .execute(&pool)
                .await;
                if let Err(e) = pruned {
                    warn!(error = %e, "[status_monitor] prune failed");
                }
            }
            ticks = ticks.wrapping_add(1);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Messages need one relay both sides share, so a dead relay in five is
    /// redundancy lost, not service lost. Counting it as degraded kept the page
    /// amber for weeks over one relay that had gone for good.
    #[test]
    fn relays_are_up_while_enough_answer_to_deliver() {
        assert_eq!(relay_health(5, 5), Health::Up);
        assert_eq!(relay_health(4, 5), Health::Up);
        assert_eq!(relay_health(3, 5), Health::Up);
        assert_eq!(relay_health(2, 5), Health::Degraded);
        assert_eq!(relay_health(0, 5), Health::Down);
        assert_eq!(relay_health(0, 0), Health::Up);
    }

    #[test]
    fn an_incident_opens_after_five_minutes_down() {
        let down = ["down"; 5];
        assert_eq!(incident_step(&down, false), IncidentStep::Open);
        assert_eq!(incident_step(&down[..4], false), IncidentStep::Nothing);
        assert_eq!(
            incident_step(&["down", "down", "up", "down", "down"], false),
            IncidentStep::Nothing
        );
        // Already open: one incident per outage, not one per minute.
        assert_eq!(incident_step(&down, true), IncidentStep::Nothing);
    }

    #[test]
    fn an_incident_resolves_on_the_first_check_that_is_not_down() {
        assert_eq!(
            incident_step(&["up", "down", "down"], true),
            IncidentStep::Resolve
        );
        assert_eq!(
            incident_step(&["degraded", "down"], true),
            IncidentStep::Resolve
        );
        assert_eq!(
            incident_step(&["down", "down"], true),
            IncidentStep::Nothing
        );
        assert_eq!(incident_step(&["up"], false), IncidentStep::Nothing);
    }

    #[test]
    fn every_component_has_an_incident_title() {
        for (key, _) in COMPONENTS {
            assert!(!incident_title(key).is_empty(), "{key}");
        }
    }

    #[test]
    fn relay_info_url_swaps_the_websocket_scheme() {
        assert_eq!(relay_info_url("wss://nos.lol"), "https://nos.lol");
        assert_eq!(
            relay_info_url("ws://localhost:7777"),
            "http://localhost:7777"
        );
    }

    #[test]
    fn slow_answers_are_degraded() {
        assert_eq!(by_latency(Duration::from_millis(50), 1000), Health::Up);
        assert_eq!(
            by_latency(Duration::from_millis(1500), 1000),
            Health::Degraded
        );
    }
}
