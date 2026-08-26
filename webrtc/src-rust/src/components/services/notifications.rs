//! Insert helper for the `notifications` table. Unlike `audit_log::log_event`, this is
//! NOT fire-and-forget -- callers run it inside their own transaction so a failed insert
//! rolls back the approval/booking it's attached to, per the requirement that the
//! notification be created atomically with the event it announces.

/// Parameters for one notification row. `notif_type` must be one of the values allowed
/// by `notifications_notif_type_check` (see `db/migrations/053_notifications.sql`) --
/// a value missing from that CHECK fails the insert loudly here (unlike audit_logs,
/// which swallows the error).
pub struct CreateNotificationParams<'a> {
    pub recipient_user_id: i32,
    pub notif_type: &'a str,
    pub title: &'a str,
    pub body: Option<&'a str>,
    pub reference_id: Option<i64>,
}

pub async fn create_notification<'e, E>(
    executor: E,
    params: CreateNotificationParams<'_>,
) -> Result<(), sqlx::Error>
where
    E: sqlx::PgExecutor<'e>,
{
    sqlx::query!(
        "INSERT INTO notifications (recipient_user_id, notif_type, title, body, reference_id)
         VALUES ($1, $2, $3, $4, $5)",
        params.recipient_user_id,
        params.notif_type,
        params.title,
        params.body,
        params.reference_id
    )
    .execute(executor)
    .await?;

    Ok(())
}
