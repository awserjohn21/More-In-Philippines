//! Reminds the lawyer and the client when a booked consultation starts within the hour.
//!
//! Idempotent by construction: each reminder is keyed by the booking under
//! `idx_notifications_dedupe`, so a re-run, a restart or a second replica inserts nothing new.
//! A rescheduled booking has its reminders cleared (`booking_reschedule::clear_reminders`) so
//! the new time is reminded too.

use sqlx::PgPool;
use std::time::Duration;
use tracing::{error, info};

use crate::components::services::notifications::NotifType;

const DEFAULT_POLL_MS: u64 = 60 * 1000;
const LEAD_MINUTES: i64 = 60;

fn env_u64(key: &str, default: u64) -> u64 {
    std::env::var(key)
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .filter(|v| *v > 0)
        .unwrap_or(default)
}

/// Never fatal, and always on: it only adds notifications.
pub fn start_booking_reminder_worker(pool: PgPool) {
    let poll_ms = env_u64("BOOKING_REMINDER_POLL_MS", DEFAULT_POLL_MS);
    info!(
        poll_ms,
        lead_minutes = LEAD_MINUTES,
        "[booking_reminder] worker started"
    );

    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_millis(poll_ms));
        loop {
            ticker.tick().await;
            remind_due(&pool).await;
        }
    });
}

/// Each side's body names the other party, which the frontend resolves to a display name.
const REMIND_LAWYERS: &str = "
    INSERT INTO notifications (recipient_user_id, notif_type, title, body, reference_id)
    SELECT s.lawyer_id::int, $1, $2,
           json_build_object('client_npub', cu.npub, 'start_time', s.start_time)::text,
           s.id
      FROM lawyer_time_slots s
      LEFT JOIN users cu ON cu.id = s.client_id
     WHERE s.status = 'booked'
       AND s.start_time > now()
       AND s.start_time <= now() + make_interval(mins => $3)
    ON CONFLICT (recipient_user_id, notif_type, reference_id) DO NOTHING";

const REMIND_CLIENTS: &str = "
    INSERT INTO notifications (recipient_user_id, notif_type, title, body, reference_id)
    SELECT s.client_id::int, $1, $2,
           json_build_object('lawyer_npub', lu.npub, 'start_time', s.start_time)::text,
           s.id
      FROM lawyer_time_slots s
      JOIN users lu ON lu.id = s.lawyer_id
     WHERE s.status = 'booked'
       AND s.client_id IS NOT NULL
       AND s.start_time > now()
       AND s.start_time <= now() + make_interval(mins => $3)
    ON CONFLICT (recipient_user_id, notif_type, reference_id) DO NOTHING";

async fn remind_due(pool: &PgPool) {
    let kind = NotifType::BookingReminder;
    for (who, sql) in [("lawyer", REMIND_LAWYERS), ("client", REMIND_CLIENTS)] {
        match sqlx::query(sql)
            .bind(kind.as_str())
            .bind(kind.title())
            .bind(LEAD_MINUTES as i32)
            .execute(pool)
            .await
        {
            Ok(r) if r.rows_affected() > 0 => {
                info!(
                    recipients = who,
                    sent = r.rows_affected(),
                    "[booking_reminder] reminders sent"
                )
            }
            Ok(_) => {}
            Err(e) => error!(recipients = who, error = ?e, "[booking_reminder] sweep failed"),
        }
    }
}
