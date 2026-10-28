//! Lawyer verification renewal: an approval lasts `renewal_window_secs()` from the lawyer's last
//! signed-challenge login (`lawyer_approval_requests.last_renewed_at`, renewed in
//! `unified_auth::gate_and_issue_session`; token refresh never renews). `is_approved_lawyer`
//! enforces the window on every guarded request; this worker additionally ends sessions by
//! deleting the refresh token and evicting the approval cache entry.
//!
//! Own-room presence only: a lawyer with `rooms.user_count > 0` on their own room is skipped
//! for up to a day past the window. A lawyer sitting in someone else's room is not tracked.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde_json::json;
use sqlx::PgPool;
use tracing::{error, info, warn};

use crate::components::services::approval_cache::ApprovalCache;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::lawyer_revocation::revoke_lawyer;

pub const RENEWAL_WINDOW_SECS: i64 = 30 * 24 * 60 * 60;
const POLL_MS: u64 = 3_600_000;
const DEFAULT_INACTIVITY_REVOKE_DAYS: i64 = 90;
const SECS_PER_DAY: i64 = 24 * 60 * 60;

fn parse_positive_i64(raw: Option<&str>) -> Option<i64> {
    raw.and_then(|v| v.trim().parse::<i64>().ok())
        .filter(|v| *v > 0)
}

/// `LAWYER_RENEWAL_WINDOW_SECS` if set to a positive integer, else 30 days.
pub fn renewal_window_secs() -> i64 {
    parse_positive_i64(std::env::var("LAWYER_RENEWAL_WINDOW_SECS").ok().as_deref())
        .unwrap_or(RENEWAL_WINDOW_SECS)
}

/// Days without a renewal before verification is revoked, and whether `raw` was a positive
/// value rejected for not exceeding the renewal window (the caller warns). Unset, empty,
/// unparsable, non-positive or too-short values give the 90-day default.
fn parse_inactivity_days(raw: Option<&str>, window_secs: i64) -> (i64, bool) {
    match parse_positive_i64(raw) {
        Some(d) if d.saturating_mul(SECS_PER_DAY) > window_secs => (d, false),
        Some(_) => (DEFAULT_INACTIVITY_REVOKE_DAYS, true),
        None => (DEFAULT_INACTIVITY_REVOKE_DAYS, false),
    }
}

/// `LAWYER_INACTIVITY_REVOKE_DAYS` (default 90); must be longer than the renewal window.
pub(crate) fn inactivity_revoke_days() -> i64 {
    static WARNED: AtomicBool = AtomicBool::new(false);
    let (days, too_short) = parse_inactivity_days(
        std::env::var("LAWYER_INACTIVITY_REVOKE_DAYS")
            .ok()
            .as_deref(),
        renewal_window_secs(),
    );
    if too_short && !WARNED.swap(true, Ordering::Relaxed) {
        warn!("[lawyer_renewal] LAWYER_INACTIVITY_REVOKE_DAYS is not longer than the renewal window; using {DEFAULT_INACTIVITY_REVOKE_DAYS}");
    }
    days
}

/// Unix timestamp at which a badge renewed at `last_renewed_unix` stops being valid.
pub fn badge_expiration_unix(last_renewed_unix: i64, window_secs: i64) -> i64 {
    last_renewed_unix.saturating_add(window_secs)
}

pub fn start_lawyer_renewal_worker(pool: PgPool, cache: std::sync::Arc<ApprovalCache>) {
    let poll_ms = parse_positive_i64(std::env::var("LAWYER_RENEWAL_POLL_MS").ok().as_deref())
        .map(|v| v as u64)
        .unwrap_or(POLL_MS);
    tokio::spawn(async move {
        info!("[lawyer_renewal] worker started (poll={poll_ms}ms)");
        loop {
            if let Err(e) = sweep(&pool, &cache).await {
                error!("[lawyer_renewal] sweep failed: {e}");
            }
            tokio::time::sleep(Duration::from_millis(poll_ms)).await;
        }
    });
}

async fn sweep(pool: &PgPool, cache: &ApprovalCache) -> Result<(), sqlx::Error> {
    let window = renewal_window_secs();
    // A live own room defers the logout, for at most a day: user_count can stick above 0.
    let expired: Vec<(i32,)> = sqlx::query_as(
        "SELECT lar.user_id FROM lawyer_approval_requests lar
         WHERE lar.approval_status = 'approved'
           AND lar.verification_status = 'active'
           AND lar.last_renewed_at < now() - make_interval(secs => $1::double precision)
           AND EXISTS (SELECT 1 FROM refresh_tokens rt WHERE rt.user_id = lar.user_id::bigint)
           AND (lar.last_renewed_at < now() - make_interval(secs => $1::double precision) - interval '1 day'
                OR NOT EXISTS (SELECT 1 FROM rooms r WHERE r.room_id = lar.user_id AND r.user_count > 0))",
    )
    .bind(window as f64)
    .fetch_all(pool)
    .await?;

    for (user_id,) in expired {
        let deleted = sqlx::query("DELETE FROM refresh_tokens WHERE user_id = $1")
            .bind(user_id as i64)
            .execute(pool)
            .await;
        if let Err(e) = deleted {
            error!(
                user_id,
                "[lawyer_renewal] failed to delete refresh token: {e}"
            );
            continue;
        }
        cache.remove(user_id);
        log_event(
            pool,
            LogEventParams {
                category: "auth",
                event_type: "lawyer.renewal_expired",
                severity: "info",
                actor_user_id: Some(user_id),
                actor_npub: None,
                actor_role: Some("lawyer"),
                message: "Lawyer verification window expired; session ended",
                details: Some(json!({ "user_id": user_id })),
            },
        )
        .await;
    }

    revoke_inactive(pool, cache).await
}

/// Revokes lawyers who have not renewed within the inactivity window.
async fn revoke_inactive(pool: &PgPool, cache: &ApprovalCache) -> Result<(), sqlx::Error> {
    let days = inactivity_revoke_days();
    let inactive: Vec<(i32,)> = sqlx::query_as(
        "SELECT user_id FROM lawyer_approval_requests
         WHERE approval_status = 'approved'
           AND verification_status = 'active'
           AND last_renewed_at < now() - make_interval(days => $1::int)",
    )
    // Clamped: a wrapped negative cast would revoke every lawyer.
    .bind(days.min(36_500) as i32)
    .fetch_all(pool)
    .await?;

    for (user_id,) in inactive {
        if let Err(e) = revoke_lawyer(pool, cache, user_id, "inactive", None, None, None).await {
            error!(user_id, "[lawyer_renewal] inactivity revoke failed: {e}");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_only_positive_integers() {
        assert_eq!(parse_positive_i64(Some("60")), Some(60));
        assert_eq!(parse_positive_i64(Some(" 7 ")), Some(7));
        assert_eq!(parse_positive_i64(Some("0")), None);
        assert_eq!(parse_positive_i64(Some("-5")), None);
        assert_eq!(parse_positive_i64(Some("abc")), None);
        assert_eq!(parse_positive_i64(None), None);
    }

    #[test]
    fn inactivity_days_parse_and_fall_back() {
        let w = RENEWAL_WINDOW_SECS;
        assert_eq!(parse_inactivity_days(None, w), (90, false));
        assert_eq!(parse_inactivity_days(Some(""), w), (90, false));
        assert_eq!(parse_inactivity_days(Some("abc"), w), (90, false));
        assert_eq!(parse_inactivity_days(Some("0"), w), (90, false));
        assert_eq!(parse_inactivity_days(Some("-3"), w), (90, false));
        assert_eq!(parse_inactivity_days(Some("120"), w), (120, false));
        assert_eq!(parse_inactivity_days(Some("31"), w), (31, false));
        assert_eq!(parse_inactivity_days(Some("30"), w), (90, true));
        assert_eq!(parse_inactivity_days(Some("7"), w), (90, true));
    }

    #[test]
    fn expiration_adds_window() {
        assert_eq!(
            badge_expiration_unix(1_000, RENEWAL_WINDOW_SECS),
            1_000 + 2_592_000
        );
        assert_eq!(badge_expiration_unix(i64::MAX, 10), i64::MAX);
    }
}
