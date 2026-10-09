//! Single source of truth for hard-deleting a user and everything that references them.
//!
//! Exists because `users` is referenced by three distinct classes of table and only one is
//! self-cleaning:
//!   1. ON DELETE CASCADE / SET NULL -- handled by Postgres, listed below for auditability only.
//!   2. FK with no ON DELETE action  -- RESTRICTs the delete; must be removed or nulled here.
//!   3. No FK at all                -- silently orphaned; must be removed here.
//!
//! Every caller MUST use this rather than issuing its own DELETE FROM users, so the two delete
//! paths (single + bulk) can never drift (§1.2).
//!
//! Auto-cleaned by CASCADE (class 1, no action needed here):
//!   affidavit_screening_submissions.lawyer_id, probono_requests.lawyer_id/client_id,
//!   pro_bono_codes.lawyer_id,
//!   pro_bono_monthly_usage.lawyer_id/user_id, account_badges.npub,
//!   screening_submissions.client_id/lawyer_id, conversations.user_a_id/user_b_id,
//!   chat_messages.sender_user_id/recipient_user_id, and -- since migration 073 --
//!   invoices.lawyer_id, btcpay_onchain_payments.lawyer_id, case_documents.lawyer_id, and
//!   matters.client_id (which in turn cascades to the matter's documents and referrals).
//! RESTRICT, checked here so it is a clean 409 rather than an opaque foreign-key error:
//!   matters.lawyer_id -- an account that is handling matters cannot be erased out from under
//!   the clients those matters belong to.
//! SET NULL by CASCADE: pro_bono_codes.used_by_user_id.
//!
//! Still deleted by hand below:
//!   lawyer_time_slots (lawyer_id, client_id) has no FK at all.
//!   invoices / btcpay_onchain_payments / case_documents (lawyer_id) gained a CASCADE FK in 073, so the
//!   database now does this itself. The explicit deletes stay on purpose: the shared LAN DB
//!   lags the migration set (see `db/migrations/SHARED_DB_CATCHUP.md`), and new code running
//!   against a database that has not had 073 yet would otherwise orphan those rows silently.
//!   Delete them once every database has 073.
//!
//! `split_payment_sessions` and `lawyer_badges` were dropped by 074 and need no handling here.

use crate::components::errors::ApiError;
use tracing::error;

pub async fn delete_user_cascade(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    user_id: i32,
) -> Result<(), ApiError> {
    // First, before anything is deleted: `matters.lawyer_id` is RESTRICT on purpose, so a lawyer
    // who is handling matters cannot be erased out from under their clients. Checking here turns
    // the foreign-key failure into an answer the admin can act on (reassign the matters, e.g. by
    // referring them on) rather than a generic database error. Closed matters count too: the
    // foreign key does not distinguish, and the history is the point.
    let has_matters = sqlx::query_scalar!(
        r#"SELECT EXISTS(SELECT 1 FROM matters WHERE lawyer_id = $1) AS "exists!""#,
        user_id
    )
    .fetch_one(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to check for matters");
        ApiError::Db(e)
    })?;

    if has_matters {
        return Err(ApiError::ConflictWithCode(
            "This lawyer is handling matters; hand them over before deleting the account".into(),
            "ACCOUNT_HAS_MATTERS",
        ));
    }

    sqlx::query!(
        "DELETE FROM support_tickets WHERE reporter_user_id = $1",
        user_id
    )
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to delete support_tickets");
        ApiError::Db(e)
    })?;

    sqlx::query!(
        "DELETE FROM admin_persona_profiles WHERE user_id = $1",
        user_id
    )
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to delete admin_persona_profiles");
        ApiError::Db(e)
    })?;

    sqlx::query!(
        "DELETE FROM user_invites WHERE created_by_user_id = $1",
        user_id
    )
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to delete user_invites");
        ApiError::Db(e)
    })?;

    sqlx::query!("UPDATE persona_tab_permissions SET updated_by_user_id = NULL WHERE updated_by_user_id = $1", user_id)
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to delete persona_tab_permissions");
        ApiError::Db(e)
    })?;

    sqlx::query!(
        "UPDATE audit_logs SET actor_user_id = NULL WHERE actor_user_id = $1",
        user_id
    )
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to update audit_logs");
        ApiError::Db(e)
    })?;

    sqlx::query!(
        "DELETE FROM calendar_events WHERE owner_user_id = $1",
        user_id as i64
    )
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to delete calendar_events");
        ApiError::Db(e)
    })?;

    sqlx::query!("DELETE FROM rooms WHERE room_id = $1", user_id)
        .execute(&mut **tx)
        .await
        .map_err(|e| {
            error!(error = ?e, user_id, "Failed to delete rooms");
            ApiError::Db(e)
        })?;

    sqlx::query!(
        "DELETE FROM refresh_tokens WHERE user_id = $1",
        user_id as i64
    )
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to delete refresh_tokens ");
        ApiError::Db(e)
    })?;

    sqlx::query!(
        "DELETE FROM lawyer_time_slots WHERE lawyer_id = $1 OR client_id = $1",
        user_id as i64
    )
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to delete lawyer_time_slots");
        ApiError::Db(e)
    })?;

    sqlx::query!("DELETE FROM invoices WHERE lawyer_id = $1", user_id)
        .execute(&mut **tx)
        .await
        .map_err(|e| {
            error!(error = ?e, user_id, "Failed to delete invoices");
            ApiError::Db(e)
        })?;

    sqlx::query!(
        "DELETE FROM btcpay_onchain_payments WHERE lawyer_id =  $1",
        user_id
    )
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to delete btcpay_onchain_payments");
        ApiError::Db(e)
    })?;

    sqlx::query!(
        "DELETE FROM case_documents
         WHERE matter_id IN (SELECT id FROM matters WHERE lawyer_id = $1 OR client_id = $1)",
        user_id
    )
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to delete case_documents");
        ApiError::Db(e)
    })?;

    sqlx::query!("DELETE FROM users WHERE id = $1", user_id)
        .execute(&mut **tx)
        .await
        .map_err(|e| {
            error!(error = ?e, user_id, "Failed to delete users");
            ApiError::Db(e)
        })?;

    Ok(())
}
