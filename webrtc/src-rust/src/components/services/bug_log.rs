//! Remembers, for each signed-in person, the unexpected server faults they hit in the last half
//! hour, so MoreInLaw on the phone can tell what went wrong on the web when they report a bug.
//!
//! This runs on every request. A fault that was the server's own (a database or internal error) is
//! noted against whoever made the request; the phone asks for them from `api/vd_bugs.rs`. If a
//! person reports "it said something went wrong" and the phone's report shows no server error,
//! the fault was not noted: they were signed out, it was older than 30 minutes, or the server
//! restarted since, because the list is held in memory only.
//!
//! Only the time, method, route pattern, kind and incident id are kept, never the error text or
//! the real path, so a route like `/rooms/{id}` cannot leak an id. The full line stays in Cloud
//! Logging under the same incident id. Nothing here may log through `tracing`, which would
//! recurse into the log layers, or panic: it runs on the request path.

use std::collections::{HashMap, VecDeque};
use std::sync::{Mutex, MutexGuard, OnceLock};

use actix_web::body::MessageBody;
use actix_web::dev::{ServiceRequest, ServiceResponse};
use actix_web::middleware::Next;
use actix_web::{Error, HttpMessage};
use chrono::{DateTime, Duration, Utc};
use serde::Serialize;

use crate::components::errors::{ApiError, BUG_INCIDENT_HEADER};
use crate::components::structs::auth::Claims;

const KEEP_FOR_MINUTES: i64 = 30;
const MAX_PER_PERSON: usize = 10;
const MAX_PEOPLE: usize = 500;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BugEntry {
    pub incident: String,
    pub at: DateTime<Utc>,
    pub method: String,
    pub route: String,
    pub kind: &'static str,
}

type Store = HashMap<String, VecDeque<BugEntry>>;

fn store() -> MutexGuard<'static, Store> {
    static STORE: OnceLock<Mutex<Store>> = OnceLock::new();
    // A panic elsewhere must not switch noting off for good.
    STORE
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

/// Eight hex characters: short enough to read out, long enough that two faults in half an hour do
/// not share one.
pub fn new_incident() -> String {
    uuid::Uuid::new_v4().simple().to_string()[..8].to_string()
}

fn fresh(entry: &BugEntry, now: DateTime<Utc>) -> bool {
    now - entry.at < Duration::minutes(KEEP_FOR_MINUTES)
}

pub fn record(npub: &str, entry: BugEntry) {
    let now = entry.at;
    let mut store = store();
    if !store.contains_key(npub) && store.len() >= MAX_PEOPLE {
        store.retain(|_, list| list.iter().any(|e| fresh(e, now)));
        if store.len() >= MAX_PEOPLE {
            let stalest = store
                .iter()
                .min_by_key(|(_, list)| list.front().map(|e| e.at))
                .map(|(npub, _)| npub.clone());
            if let Some(stalest) = stalest {
                store.remove(&stalest);
            }
        }
    }
    let list = store.entry(npub.to_string()).or_default();
    list.push_front(entry);
    list.truncate(MAX_PER_PERSON);
}

/// This person's faults from the last 30 minutes, newest first.
pub fn recent_for(npub: &str, now: DateTime<Utc>) -> Vec<BugEntry> {
    store()
        .get(npub)
        .map(|list| list.iter().filter(|e| fresh(e, now)).cloned().collect())
        .unwrap_or_default()
}

/// Notes a server fault against the signed-in caller. Never fails the request.
pub async fn record_bugs<B: MessageBody>(
    req: ServiceRequest,
    next: Next<B>,
) -> Result<ServiceResponse<B>, Error> {
    let res = next.call(req).await?;
    let incident = res
        .headers()
        .get(BUG_INCIDENT_HEADER)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let kind = res
        .response()
        .error()
        .and_then(|e| e.as_error::<ApiError>())
        .and_then(ApiError::bug_kind);
    let npub = res
        .request()
        .extensions()
        .get::<Claims>()
        .map(|c| c.sub.clone());
    if let (Some(incident), Some(kind), Some(npub)) = (incident, kind, npub) {
        record(
            &npub,
            BugEntry {
                incident,
                at: Utc::now(),
                method: res.request().method().to_string(),
                route: res
                    .request()
                    .match_pattern()
                    .unwrap_or_else(|| "unmatched".to_string()),
                kind,
            },
        );
    }
    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;
    use actix_web::middleware::from_fn;
    use actix_web::{test as actix_test, web, App, HttpResponse};

    fn entry(at: DateTime<Utc>, incident: &str) -> BugEntry {
        BugEntry {
            incident: incident.into(),
            at,
            method: "GET".into(),
            route: "/x".into(),
            kind: "internal error",
        }
    }

    #[test]
    fn entries_are_kept_per_person() {
        let now = Utc::now();
        record("kept-a", entry(now, "aaaa0001"));
        assert_eq!(recent_for("kept-a", now).len(), 1);
        assert!(recent_for("kept-b", now).is_empty());
    }

    #[test]
    fn old_entries_are_dropped() {
        let now = Utc::now();
        record("old-a", entry(now - Duration::minutes(31), "aaaa0002"));
        record("old-a", entry(now - Duration::minutes(5), "aaaa0003"));
        let found = recent_for("old-a", now);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].incident, "aaaa0003");
    }

    #[test]
    fn ten_per_person_newest_first() {
        let now = Utc::now();
        for i in 0..12 {
            record("ten-a", entry(now, &format!("id{i:02}")));
        }
        let found = recent_for("ten-a", now);
        assert_eq!(found.len(), MAX_PER_PERSON);
        assert_eq!(found[0].incident, "id11");
    }

    #[test]
    fn the_person_cap_evicts_the_stalest() {
        let now = Utc::now();
        let long_ago = now - Duration::days(2);
        for i in 0..MAX_PEOPLE {
            record(&format!("cap-{i}"), entry(long_ago, "cap"));
        }
        record("cap-newcomer", entry(now, "cap"));
        assert_eq!(recent_for("cap-newcomer", now).len(), 1);
        assert!(store().len() <= MAX_PEOPLE + 1);
    }

    #[test]
    fn an_incident_is_eight_hex_characters() {
        let id = new_incident();
        assert_eq!(id.len(), 8);
        assert!(id.chars().all(|c| c.is_ascii_hexdigit()));
    }

    fn claims(npub: &str) -> Claims {
        Claims {
            sub: npub.into(),
            user_id: 1,
            role: "client".into(),
            token_type: "access".into(),
            jti: None,
            approval_status: "approved".into(),
            exp: usize::MAX,
        }
    }

    async fn fails(path: web::Path<String>) -> Result<HttpResponse, ApiError> {
        match path.as_str() {
            "bad" => Err(ApiError::BadRequest("x".into())),
            _ => Err(ApiError::Internal("x".into())),
        }
    }

    async fn call(npub: Option<&'static str>, path: &str) {
        let app = actix_test::init_service(
            App::new()
                .wrap(from_fn(record_bugs))
                .wrap(from_fn(
                    move |req: ServiceRequest, next: Next<_>| async move {
                        if let Some(npub) = npub {
                            req.extensions_mut().insert(claims(npub));
                        }
                        next.call(req).await
                    },
                ))
                .route("/x/{id}", web::get().to(fails)),
        )
        .await;
        let _ =
            actix_test::call_service(&app, actix_test::TestRequest::get().uri(path).to_request())
                .await;
    }

    #[tokio::test]
    async fn a_server_fault_is_recorded_with_its_route_pattern() {
        call(Some("mw-a"), "/x/secret-room").await;
        let found = recent_for("mw-a", Utc::now());
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].route, "/x/{id}");
        assert_eq!(found[0].method, "GET");
        assert_eq!(found[0].kind, "internal error");
    }

    #[tokio::test]
    async fn a_client_error_is_not_recorded() {
        call(Some("mw-b"), "/x/bad").await;
        assert!(recent_for("mw-b", Utc::now()).is_empty());
    }

    #[tokio::test]
    async fn a_signed_out_fault_is_not_recorded() {
        call(None, "/x/anything").await;
        assert!(recent_for("", Utc::now()).is_empty());
    }
}
