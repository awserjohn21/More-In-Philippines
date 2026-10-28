//! Lawyer verification revocation. One transaction drops the approval, revokes the platform
//! badge (re-queued so the outbox publishes `status: revoked`) and ends the session; the
//! approval cache is evicted afterwards. The lawyer resubmits verification to get back in.
//! Bookings are held, not cancelled: the upcoming ones are returned and logged for the Host.

use chrono::{DateTime, Utc};
use serde_json::json;
use sqlx::PgPool;
use tracing::error;

use crate::components::services::approval_cache::ApprovalCache;
use crate::components::services::audit_log::{log_event, LogEventParams};

/// Who triggered a revocation; `None` for the inactivity worker.
pub struct RevocationActor<'a> {
    pub user_id: i32,
    pub npub: &'a str,
    pub role: &'a str,
}

/// Reasons that mark the key itself as lost or stolen.
fn is_compromised_reason(reason: &str) -> bool {
    reason == "lost_device"
}

/// Revokes `user_id`'s verification and returns their upcoming client bookings.
/// `Ok(None)` means they were not currently verified.
pub async fn revoke_lawyer(
    pool: &PgPool,
    cache: &ApprovalCache,
    user_id: i32,
    reason: &str,
    actor: Option<RevocationActor<'_>>,
    note: Option<&str>,
    category: Option<&str>,
) -> Result<Option<Vec<serde_json::Value>>, sqlx::Error> {
    let mut tx = pool.begin().await?;

    // A lost key is never verified again; it may escalate an already revoked lawyer.
    let compromised = is_compromised_reason(reason);
    let revoked = sqlx::query(
        "UPDATE lawyer_approval_requests
            SET approval_status = 'pending', verification_status = $2, updated_at = now(),
                revoked_reason = $4, revoked_note = $5, revoked_at = now()
          WHERE user_id = $1
            AND ((approval_status = 'approved' AND verification_status = 'active')
                 OR ($3 AND verification_status = 'revoked'))",
    )
    .bind(user_id)
    .bind(if compromised {
        "compromised"
    } else {
        "revoked"
    })
    .bind(compromised)
    // Kept on the row, not only in the audit log, so the lawyer's own status can say why (111).
    .bind(reason)
    .bind(note)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if revoked == 0 {
        tx.rollback().await?;
        return Ok(None);
    }

    let npub: String = sqlx::query_scalar("SELECT npub FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_one(&mut *tx)
        .await?;

    sqlx::query(
        "UPDATE account_badges
            SET revoked_at = now(), nostr_delivery_status = 'pending',
                nostr_delivery_attempts = 0, nostr_next_attempt_at = now(), nostr_last_error = NULL
          WHERE npub = $1 AND badge_type = 'lawyer' AND revoked_at IS NULL",
    )
    .bind(&npub)
    .execute(&mut *tx)
    .await?;

    sqlx::query("DELETE FROM refresh_tokens WHERE user_id = $1")
        .bind(user_id as i64)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;
    cache.remove(user_id);
    let bookings = upcoming_bookings(pool, user_id).await;

    log_event(
        pool,
        LogEventParams {
            category: "account_admin",
            event_type: "lawyer.verification_revoked",
            severity: "warning",
            actor_user_id: actor.as_ref().map(|a| a.user_id),
            actor_npub: actor.as_ref().map(|a| a.npub),
            actor_role: actor.as_ref().map(|a| a.role),
            message: "Lawyer verification revoked",
            details: Some(json!({
                "lawyer_user_id": user_id,
                "lawyer_npub": npub,
                "reason": reason,
                "category": category,
                "compromised": compromised,
                "note": note,
                "upcoming_bookings": bookings,
            })),
        },
    )
    .await;
    Ok(Some(bookings))
}

/// Booked or pending client slots that have not ended. Already committed, so a read error
/// only loses the list (logged), never the revocation.
pub(crate) async fn upcoming_bookings(pool: &PgPool, user_id: i32) -> Vec<serde_json::Value> {
    let rows: Result<Vec<(i64, i64, DateTime<Utc>, DateTime<Utc>, String)>, _> = sqlx::query_as(
        "SELECT id, client_id, start_time, end_time, status::text FROM lawyer_time_slots
          WHERE lawyer_id = $1 AND client_id IS NOT NULL
            AND status IN ('booked', 'pending') AND end_time > now()
          ORDER BY start_time",
    )
    .bind(user_id as i64)
    .fetch_all(pool)
    .await;
    match rows {
        Ok(rows) => rows
            .into_iter()
            .map(|(id, client_id, start, end, status)| {
                json!({ "slot_id": id, "client_id": client_id, "start_time": start,
                        "end_time": end, "status": status })
            })
            .collect(),
        Err(e) => {
            error!(error = ?e, user_id, "failed to list bookings of a revoked lawyer");
            Vec::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::is_compromised_reason;

    #[test]
    fn only_lost_device_marks_the_key_compromised() {
        assert!(is_compromised_reason("lost_device"));
        assert!(!is_compromised_reason("host_revoked"));
        assert!(!is_compromised_reason("inactive"));
    }
}
