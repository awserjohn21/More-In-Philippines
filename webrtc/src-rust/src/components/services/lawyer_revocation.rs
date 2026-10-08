//! Lawyer verification revocation. One transaction drops the approval, revokes the platform
//! badge (re-queued so the outbox publishes `status: revoked`) and ends the session; the
//! approval cache is evicted afterwards. The lawyer resubmits verification to get back in.

use serde_json::json;
use sqlx::PgPool;

use crate::components::services::approval_cache::ApprovalCache;
use crate::components::services::audit_log::{log_event, LogEventParams};

/// Who triggered a revocation; `None` for the inactivity worker.
pub struct RevocationActor<'a> {
    pub user_id: i32,
    pub npub: &'a str,
    pub role: &'a str,
}

/// Revokes `user_id`'s verification. `Ok(false)` means they were not currently verified.
pub async fn revoke_lawyer(
    pool: &PgPool,
    cache: &ApprovalCache,
    user_id: i32,
    reason: &str,
    actor: Option<RevocationActor<'_>>,
    note: Option<&str>,
) -> Result<bool, sqlx::Error> {
    let mut tx = pool.begin().await?;

    let revoked = sqlx::query(
        "UPDATE lawyer_approval_requests
            SET approval_status = 'pending', verification_status = 'revoked', updated_at = now()
          WHERE user_id = $1 AND approval_status = 'approved' AND verification_status = 'active'",
    )
    .bind(user_id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if revoked == 0 {
        tx.rollback().await?;
        return Ok(false);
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
                "note": note,
            })),
        },
    )
    .await;
    Ok(true)
}
