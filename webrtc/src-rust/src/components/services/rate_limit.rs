//! Per-peer-IP rate limiter middleware built on `governor` (MIT), replacing the GPL-3.0
//! `actix-governor`. Same semantics: one token replenishes every `period`, up to `burst`.

use std::net::IpAddr;
use std::num::NonZeroU32;
use std::sync::Arc;
use std::time::Duration;

use actix_web::body::{BoxBody, MessageBody};
use actix_web::dev::{ServiceRequest, ServiceResponse};
use actix_web::http::{header, StatusCode};
use actix_web::middleware::Next;
use actix_web::{Error, HttpResponse};
use governor::clock::{Clock, DefaultClock};
use governor::{DefaultKeyedRateLimiter, Quota, RateLimiter};

#[derive(Clone)]
pub struct IpRateLimiter {
    inner: Arc<DefaultKeyedRateLimiter<IpAddr>>,
}

impl IpRateLimiter {
    /// One request is replenished every `period`; up to `burst` may arrive at once.
    pub fn new(period: Duration, burst: u32) -> Self {
        let burst = NonZeroU32::new(burst).expect("rate-limit burst must be non-zero");
        let quota = Quota::with_period(period)
            .expect("rate-limit period must be non-zero")
            .allow_burst(burst);
        Self {
            inner: Arc::new(RateLimiter::keyed(quota)),
        }
    }

    /// `Ok` if the request may proceed, else the seconds until it could.
    fn check(&self, ip: IpAddr) -> Result<(), u64> {
        self.inner.check_key(&ip).map_err(|not_until| {
            not_until
                .wait_time_from(DefaultClock::default().now())
                .as_secs()
                + 1
        })
    }

    /// Use as `.wrap(from_fn(move |req, next| limiter.clone().handle(req, next)))`.
    pub async fn handle(
        self,
        req: ServiceRequest,
        next: Next<impl MessageBody + 'static>,
    ) -> Result<ServiceResponse<BoxBody>, Error> {
        // Peer address, as actix-governor's default extractor did; no peer means no key.
        let Some(ip) = req.peer_addr().map(|a| a.ip()) else {
            let resp = HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Internal server error",
                "code": "INTERNAL_ERROR",
            }));
            return Ok(req.into_response(resp).map_into_boxed_body());
        };
        match self.check(ip) {
            Ok(()) => next.call(req).await.map(|r| r.map_into_boxed_body()),
            Err(wait) => {
                let resp = HttpResponse::build(StatusCode::TOO_MANY_REQUESTS)
                    .insert_header((header::RETRY_AFTER, wait.to_string()))
                    .json(serde_json::json!({
                        "error": format!("Too many requests. Retry in {wait}s."),
                        "code": "RATE_LIMITED",
                        "details": { "retry_after_secs": wait },
                    }));
                Ok(req.into_response(resp).map_into_boxed_body())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use actix_web::middleware::from_fn;
    use actix_web::{test, web, App};

    #[actix_web::test]
    async fn allows_burst_then_429_then_recovers() {
        let limiter = IpRateLimiter::new(Duration::from_millis(200), 3);
        let app = test::init_service(
            App::new().service(
                web::scope("")
                    .wrap(from_fn(move |req, next| limiter.clone().handle(req, next)))
                    .route("/x", web::get().to(|| async { "ok" })),
            ),
        )
        .await;
        let hit = |peer: &str| {
            test::TestRequest::get()
                .uri("/x")
                .peer_addr(format!("{peer}:1234").parse().unwrap())
                .to_request()
        };

        for _ in 0..3 {
            assert_eq!(
                test::call_service(&app, hit("10.0.0.1")).await.status(),
                200
            );
        }
        let blocked = test::call_service(&app, hit("10.0.0.1")).await;
        assert_eq!(blocked.status(), 429);
        assert!(blocked.headers().contains_key("retry-after"));
        let body: serde_json::Value = test::read_body_json(blocked).await;
        assert_eq!(body["code"], "RATE_LIMITED");
        assert!(body["error"].is_string());

        // Another peer has its own bucket.
        assert_eq!(
            test::call_service(&app, hit("10.0.0.2")).await.status(),
            200
        );

        tokio::time::sleep(Duration::from_millis(250)).await;
        assert_eq!(
            test::call_service(&app, hit("10.0.0.1")).await.status(),
            200
        );
    }
}
