//! `GET /api/vd/bugs`: gives a signed-in MoreInLaw phone the unexpected server faults that same
//! person hit in the last 30 minutes, so a bug they report about the web can say what the server
//! did. If a report from the phone shows no server error when the person saw one, this returned
//! an empty list: see `services/bug_log.rs` for why. Only the caller's own faults are ever
//! returned, and never the error text.

use actix_web::HttpResponse;
use chrono::Utc;

use crate::components::services::bug_log;
use crate::components::structs::auth::Claims;

pub async fn get_bugs(claims: Claims) -> HttpResponse {
    HttpResponse::Ok().json(serde_json::json!({
        "bugs": bug_log::recent_for(&claims.sub, Utc::now()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::components::services::bug_log::{record, BugEntry};
    use actix_web::{test as actix_test, web, App};

    #[tokio::test]
    async fn only_the_callers_bugs_are_returned() {
        let now = Utc::now();
        let entry = |incident: &str| BugEntry {
            incident: incident.into(),
            at: now,
            method: "GET".into(),
            route: "/x".into(),
            kind: "internal error",
        };
        record("vdb-mine", entry("mine0001"));
        record("vdb-other", entry("othr0001"));
        let app =
            actix_test::init_service(
                App::new()
                    .wrap(actix_web::middleware::from_fn(
                        |req: actix_web::dev::ServiceRequest,
                         next: actix_web::middleware::Next<_>| async move {
                            use actix_web::HttpMessage;
                            req.extensions_mut().insert(Claims {
                                sub: "vdb-mine".into(),
                                user_id: 1,
                                role: "client".into(),
                                token_type: "access".into(),
                                jti: None,
                                approval_status: "approved".into(),
                                exp: usize::MAX,
                            });
                            next.call(req).await
                        },
                    ))
                    .route("/bugs", web::get().to(get_bugs)),
            )
            .await;
        let body: serde_json::Value = actix_test::call_and_read_body_json(
            &app,
            actix_test::TestRequest::get().uri("/bugs").to_request(),
        )
        .await;
        let bugs = body["bugs"].as_array().unwrap();
        assert_eq!(bugs.len(), 1);
        assert_eq!(bugs[0]["incident"], "mine0001");
        assert!(bugs[0].get("message").is_none());
    }
}
