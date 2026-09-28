//! PAYMENT_GATE — kill switch for starting new payments. `grep -rn PAYMENT_GATE` lists every
//! call site, which is the removal checklist.
//!
//! Only the two endpoints that START a payment are gated. Check, confirm and refund stay open
//! so payments taken before the switch can still settle and refund.

use actix_web::HttpResponse;

/// `true`/`1`/`yes`, case-insensitive. Absent or unparseable means off, so a deployment that
/// forgets the variable does not sell consultations.
pub fn payments_enabled() -> bool {
    std::env::var("PAYMENTS_ENABLED")
        .map(|v| {
            let v = v.trim().to_ascii_lowercase();
            v == "true" || v == "1" || v == "yes"
        })
        .unwrap_or(false)
}

/// 503, not 403: a withdrawn capability, not a missing permission. Names the alternative.
pub fn payments_disabled_response() -> HttpResponse {
    HttpResponse::ServiceUnavailable().json(serde_json::json!({
        "error": "Paid booking is still being worked on and is unavailable for now. \
                  Consultations are being booked with pro bono codes — ask your lawyer for one.",
        "code": "PAYMENTS_DISABLED",
        "details": {}
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    /// `set_var` is process-global.
    static ENV_LOCK: Mutex<()> = Mutex::new(());

    fn with_value<T>(value: Option<&str>, f: impl FnOnce() -> T) -> T {
        let _guard = ENV_LOCK.lock().unwrap_or_else(|p| p.into_inner());
        let previous = std::env::var("PAYMENTS_ENABLED").ok();
        match value {
            Some(v) => std::env::set_var("PAYMENTS_ENABLED", v),
            None => std::env::remove_var("PAYMENTS_ENABLED"),
        }
        let out = f();
        match previous {
            Some(v) => std::env::set_var("PAYMENTS_ENABLED", v),
            None => std::env::remove_var("PAYMENTS_ENABLED"),
        }
        out
    }

    #[test]
    fn absent_means_off() {
        assert!(!with_value(None, payments_enabled));
    }

    #[test]
    fn accepts_the_spellings_an_operator_will_type() {
        for v in ["true", "TRUE", "True", " true ", "1", "yes", "YES"] {
            assert!(with_value(Some(v), payments_enabled), "{v:?} should enable");
        }
    }

    #[test]
    fn everything_else_leaves_payments_off() {
        // "on" reads as enabling and is deliberately not accepted.
        for v in ["false", "0", "no", "", "   ", "enabled", "on", "maybe"] {
            assert!(
                !with_value(Some(v), payments_enabled),
                "{v:?} should not enable"
            );
        }
    }

    #[test]
    fn refusal_is_503() {
        assert_eq!(payments_disabled_response().status().as_u16(), 503);
    }
}
