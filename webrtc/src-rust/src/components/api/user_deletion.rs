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
//!   affidavit_screening_submissions.lawyer_id, approval.lawyer_id, pro_bono_codes.lawyer_id,
//!   pro_bono_monthly_usage.lawyer_id/user_id, lawyer_badges.npub,
//!   screening_submissions.client_id/lawyer_id, conversations.user_a_id/user_b_id,
//!   chat_messages.sender_user_id/recipient_user_id.
//! SET NULL by CASCADE: pro_bono_codes.used_by_user_id.
//!
//! Class 3 tables (no FK at all, handled manually below):
//!   lawyer_time_slots (lawyer_id, client_id), invoices (lawyer_id),
//!   btcpay_onchain_payments (lawyer_id), tickets (lawyer_id), split_payment_sessions (lawyer_id).
//!
//! `split_payment_sessions` is not defined in `webrtc/db/dump.sql` or any tracked migration --
//! it predates this repo's schema tracking and only still exists on some deployed DBs (see
//! `db/migrations/SHARED_DB_CATCHUP.md`). Its cleanup is therefore existence-checked at
//! runtime rather than assumed, so this cascade (and every caller of it) doesn't hard-fail on
//! environments built fresh from the tracked schema (CI, disaster recovery, fresh dev DBs).

use crate::components::errors::ApiError;
use tracing::error;

pub async fn delete_user_cascade(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    user_id: i32,
) -> Result<(), ApiError> {

    sqlx::query!("DELETE FROM support_tickets WHERE reporter_user_id = $1", user_id)
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to delete support_tickets");
        ApiError::Db(e)
    })?;

    sqlx::query!("DELETE FROM ticket_escalation_history WHERE escalated_by_tech_admin_id = $1", user_id)
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to delete ticket_escalation_history");
        ApiError::Db(e)
    })?;

    sqlx::query!("UPDATE support_tickets SET assignee_tech_admin_id = NULL WHERE assignee_tech_admin_id = $1", user_id)
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to nullify asignee_tech_admin_id on support_tickets");
        ApiError::Db(e)
    })?;

    sqlx::query!("UPDATE support_tickets SET escalated_by_tech_admin_id = NULL WHERE escalated_by_tech_admin_id = $1", user_id)
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to nullify escalated_by_tech_admin_id on support_tickets");
        ApiError::Db(e)
    })?;

    sqlx::query!("DELETE FROM admin_persona_profiles WHERE user_id = $1", user_id)
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to delete admin_persona_profiles");
        ApiError::Db(e)
    })?;

    sqlx::query!("DELETE FROM user_invites WHERE created_by_user_id = $1", user_id)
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

    sqlx::query!("UPDATE audit_logs SET actor_user_id = NULL WHERE actor_user_id = $1", user_id)
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to update audit_logs");
        ApiError::Db(e)
    })?;

    sqlx::query!("DELETE FROM tech_admin_submissions WHERE tech_admin_id = $1", user_id)
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to delete tech_admin_submissions");
        ApiError::Db(e)
    })?;

    sqlx::query!("DELETE FROM calendar_events WHERE owner_user_id = $1", user_id as i64)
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

    sqlx::query!("DELETE FROM refresh_tokens WHERE user_id = $1", user_id as i64)
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to delete refresh_tokens ");
        ApiError::Db(e)
    })?;

    sqlx::query!("DELETE FROM lawyer_time_slots WHERE lawyer_id = $1 OR client_id = $1", user_id as i64)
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

    sqlx::query!("DELETE FROM btcpay_onchain_payments WHERE lawyer_id =  $1", user_id)
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to delete btcpay_onchain_payments");
        ApiError::Db(e)
    })?;

    sqlx::query!("DELETE FROM tickets WHERE lawyer_id = $1", user_id)
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to delete tickets");
        ApiError::Db(e)
    })?;

    let split_payment_sessions_exists: bool = sqlx::query_scalar(
        "SELECT to_regclass('public.split_payment_sessions') IS NOT NULL",
    )
    .fetch_one(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to check split_payment_sessions existence");
        ApiError::Db(e)
    })?;

    if split_payment_sessions_exists {
        sqlx::query("DELETE FROM split_payment_sessions WHERE lawyer_id = $1")
        .bind(user_id)
        .execute(&mut **tx)
        .await
        .map_err(|e| {
            error!(error = ?e, user_id, "Failed to delete split_payment_sessions");
            ApiError::Db(e)
        })?;
    }

    sqlx::query!("DELETE FROM users WHERE id = $1", user_id)
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "Failed to delete users");
        ApiError::Db(e)
    })?;



    Ok(())
}