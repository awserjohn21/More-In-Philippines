//! Shared account removal: reversible deactivation, and true deletion for accounts that never
//! acted. Used by every role's removal path so the rules live in exactly one place.
//!
//! Why two tiers rather than a plain `DELETE`:
//!
//! Migration 019 gave every FK referencing `users` an explicit `ON DELETE` action, so a bare
//! `DELETE FROM users` now *succeeds* where it used to fail with an FK violation. That is the
//! bug fix -- but it also means nothing at the database level stops us from erasing the actor
//! behind an `audit_logs` entry or a support ticket. `hard_delete_account` re-imposes that
//! limit in code: if the account left a trace, it must be deactivated instead. Deactivation is
//! reversible and keeps the audit trail intact; deletion is reserved for accounts (a mistyped
//! invite, a never-used seat) that have no history to lose.
//!
//! Deactivation is enforced at the two DB-touching auth boundaries -- login and refresh -- plus
//! immediate revocation of the stored refresh token here. `bearer_auth_middleware` deliberately
//! stays a pure JWT check with no DB round-trip, so an already-issued access token survives
//! until it expires; that window is the 5-minute access-token TTL, not the 30-day refresh one.

use serde_json::json;
use sqlx::PgPool;
use tracing::error;

use crate::components::errors::ApiError;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::structs::auth::Claims;

/// Tables where deleting the user would irreversibly lose *who did it*. Their FKs are
/// `ON DELETE SET NULL`, so the row survives with an anonymous actor rather than erroring --
/// which is precisely why this check has to be explicit in code.
///
/// `audit_logs` is deliberately **absent**. It denormalises `actor_npub` and `actor_role`
/// alongside the FK, so nulling `actor_user_id` still leaves a fully attributable record; the
/// security log is not degraded by the delete. Probing it would also make hard delete
/// impossible for every invite-created account, since `redeem_invite` writes an
/// `account_admin.invite_redeemed` row attributed to the brand-new user the moment it exists --
/// exactly the never-used account this path is meant to be able to remove.
const HISTORY_PROBES: &[(&str, &str)] = &[
    ("support_tickets", "reporter_user_id"),
    ("support_tickets", "assignee_tech_admin_id"),
    ("support_tickets", "escalated_by_tech_admin_id"),
    ("ticket_escalation_history", "escalated_by_tech_admin_id"),
    ("user_invites", "created_by_user_id"),
];

/// Rejects a request whose account is deactivated, or gone entirely.
///
/// Called from the two auth boundaries that already touch the database -- login and token
/// refresh -- rather than from `bearer_auth_middleware`, which is deliberately a pure JWT check
/// with no DB round-trip. The consequence is that an access token issued before deactivation
/// stays valid until it expires (5 minutes), which is why `deactivate_account` also deletes the
/// refresh token: without that, the 30-day refresh window would keep renewing it indefinitely.
///
/// The "row missing" case matters most on the refresh path. `refresh_token` validates purely
/// against `refresh_tokens` plus the JWT's own claims and never re-reads `users`, so before this
/// check a deleted account could keep rotating itself fresh access tokens for the remainder of
/// the refresh window.
pub async fn ensure_account_active(pool: &PgPool, user_id: i32) -> Result<(), ApiError> {
    let row = sqlx::query!("SELECT deactivated_at FROM users WHERE id = $1", user_id)
        .fetch_optional(pool)
        .await
        .map_err(|e| {
            error!(error = ?e, user_id, "[ACCOUNT] DB error checking account status");
            ApiError::Db(e)
        })?;

    match row {
        None => Err(ApiError::account_deactivated(
            "This account no longer exists",
        )),
        Some(r) if r.deactivated_at.is_some() => Err(ApiError::account_deactivated(
            "This account has been deactivated. Contact your administrator.",
        )),
        Some(_) => Ok(()),
    }
}

/// Counts the rows that would be orphaned by deleting `user_id`.
///
/// Runtime `query_scalar` rather than the `query!` macro: the table/column pair comes from the
/// constant above, which the compile-time macros can't parameterise over. The identifiers are
/// hardcoded here, never caller-supplied, so there is no injection surface.
async fn history_row_count(pool: &PgPool, user_id: i32) -> Result<i64, sqlx::Error> {
    let mut total = 0_i64;
    for (table, column) in HISTORY_PROBES {
        let sql = format!("SELECT COUNT(*) FROM {table} WHERE {column} = $1");
        total += sqlx::query_scalar::<_, i64>(&sql)
            .bind(user_id)
            .fetch_one(pool)
            .await?;
    }
    Ok(total)
}

/// Marks an account deactivated and kills its stored refresh token in one transaction.
///
/// Idempotent: deactivating an already-deactivated account is a no-op that still returns `Ok`,
/// so a double-click can't produce a spurious error or overwrite the original timestamp.
pub async fn deactivate_account(
    pool: &PgPool,
    target_user_id: i32,
    target_npub: &str,
    actor: &Claims,
) -> Result<(), ApiError> {
    let mut tx = pool.begin().await.map_err(|e| {
        error!(error = ?e, "[ACCOUNT] DB error starting deactivate transaction");
        ApiError::Db(e)
    })?;

    sqlx::query!(
        "UPDATE users SET deactivated_at = NOW(), deactivated_by_user_id = $2
         WHERE id = $1 AND deactivated_at IS NULL",
        target_user_id,
        actor.user_id
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| {
        error!(error = ?e, target_user_id, "[ACCOUNT] DB error deactivating account");
        ApiError::Db(e)
    })?;

    // Revoke the session in the same transaction -- a deactivation that leaves a usable
    // refresh token behind is not a deactivation.
    // `refresh_tokens.user_id` is bigint while `users.id` is integer -- the same widening cast
    // every login path already does when it upserts the token.
    sqlx::query!(
        "DELETE FROM refresh_tokens WHERE user_id = $1",
        target_user_id as i64
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| {
        error!(error = ?e, target_user_id, "[ACCOUNT] DB error revoking refresh token");
        ApiError::Db(e)
    })?;

    tx.commit().await.map_err(|e| {
        error!(error = ?e, "[ACCOUNT] DB error committing deactivate");
        ApiError::Db(e)
    })?;

    log_event(
        pool,
        LogEventParams {
            category: "account_admin",
            event_type: "account_admin.account_deactivated",
            severity: "warning",
            actor_user_id: Some(actor.user_id),
            actor_npub: Some(&actor.sub),
            actor_role: Some(&actor.role),
            message: "Account deactivated",
            details: Some(json!({ "npub": target_npub, "user_id": target_user_id })),
        },
    )
    .await;

    Ok(())
}

/// Restores a deactivated account. The user must log in again -- deactivation deleted the
/// refresh token and we deliberately do not resurrect it.
pub async fn reactivate_account(
    pool: &PgPool,
    target_user_id: i32,
    target_npub: &str,
    actor: &Claims,
) -> Result<(), ApiError> {
    sqlx::query!(
        "UPDATE users SET deactivated_at = NULL, deactivated_by_user_id = NULL WHERE id = $1",
        target_user_id
    )
    .execute(pool)
    .await
    .map_err(|e| {
        error!(error = ?e, target_user_id, "[ACCOUNT] DB error reactivating account");
        ApiError::Db(e)
    })?;

    log_event(
        pool,
        LogEventParams {
            category: "account_admin",
            event_type: "account_admin.account_reactivated",
            severity: "info",
            actor_user_id: Some(actor.user_id),
            actor_npub: Some(&actor.sub),
            actor_role: Some(&actor.role),
            message: "Account reactivated",
            details: Some(json!({ "npub": target_npub, "user_id": target_user_id })),
        },
    )
    .await;

    Ok(())
}

/// Permanently removes an account, but only if it has no history worth preserving.
///
/// Returns `ApiError::account_has_history` (409 `ACCOUNT_HAS_HISTORY`) when the account appears
/// in any of `HISTORY_PROBES`; the caller should surface "deactivate instead". Everything the
/// account *owns* (submissions, persona profile, calendar, room, badge, chat, refresh token) is
/// removed by the cascades that migration 019 established -- no manual cleanup here.
///
/// The `audit_logs` entry written below outlives the account by design: its `actor_npub` is a
/// plain column, so the record of the deletion survives the deleted row.
pub async fn hard_delete_account(
    pool: &PgPool,
    target_user_id: i32,
    target_npub: &str,
    actor: &Claims,
) -> Result<(), ApiError> {
    let history = history_row_count(pool, target_user_id).await.map_err(|e| {
        error!(error = ?e, target_user_id, "[ACCOUNT] DB error counting account history");
        ApiError::Db(e)
    })?;

    if history > 0 {
        return Err(ApiError::account_has_history(format!(
            "This account has {history} activity record(s) and cannot be deleted. \
             Deactivate it instead so the audit trail stays intact."
        )));
    }

    let result = sqlx::query!("DELETE FROM users WHERE id = $1", target_user_id)
        .execute(pool)
        .await
        .map_err(|e| {
            error!(error = ?e, target_user_id, "[ACCOUNT] DB error deleting account");
            ApiError::Db(e)
        })?;

    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound("Account not found".into()));
    }

    log_event(
        pool,
        LogEventParams {
            category: "account_admin",
            event_type: "account_admin.account_deleted",
            severity: "warning",
            actor_user_id: Some(actor.user_id),
            actor_npub: Some(&actor.sub),
            actor_role: Some(&actor.role),
            message: "Account permanently deleted",
            details: Some(json!({ "npub": target_npub, "user_id": target_user_id })),
        },
    )
    .await;

    Ok(())
}
