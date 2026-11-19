//! Reminds the lawyer and the client 1 hour and again 30 minutes before a booked consultation,
//! and takes the reminders back when the booking is cancelled.
//!
//! Idempotent by construction: each reminder is keyed by the booking under
//! `idx_notifications_dedupe`, so a re-run, a restart or a second replica inserts nothing new.
//! The two windows do not overlap, so a booking made 20 minutes ahead gets only the second.
//! A rescheduled booking has its reminders cleared (`booking_reschedule::clear_reminders`) so
//! the new time is reminded too.

use sqlx::PgPool;
use std::time::Duration;
use tracing::{error, info};

use crate::components::services::notifications::NotifType;

const DEFAULT_POLL_MS: u64 = 60 * 1000;
/// (type, starts more than this many minutes away, at most this many).
const WINDOWS: [(NotifType, i32, i32); 2] = [
    (NotifType::BookingReminder, 30, 60),
    (NotifType::BookingReminderSoon, 0, 30),
];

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
    info!(poll_ms, "[booking_reminder] worker started");

    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_millis(poll_ms));
        loop {
            ticker.tick().await;
            remind_due(&pool).await;
            supersede_hour_reminders(&pool).await;
            withdraw_cancelled(&pool).await;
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
       AND s.start_time > now() + make_interval(mins => $3)
       AND s.start_time <= now() + make_interval(mins => $4)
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
       AND s.start_time > now() + make_interval(mins => $3)
       AND s.start_time <= now() + make_interval(mins => $4)
    ON CONFLICT (recipient_user_id, notif_type, reference_id) DO NOTHING";

async fn remind_due(pool: &PgPool) {
    for (kind, after, until) in WINDOWS {
        for (who, sql) in [("lawyer", REMIND_LAWYERS), ("client", REMIND_CLIENTS)] {
            match sqlx::query(sql)
                .bind(kind.as_str())
                .bind(kind.title())
                .bind(after)
                .bind(until)
                .execute(pool)
                .await
            {
                Ok(r) if r.rows_affected() > 0 => {
                    info!(
                        recipients = who,
                        kind = kind.as_str(),
                        sent = r.rows_affected(),
                        "[booking_reminder] reminders sent"
                    )
                }
                Ok(_) => {}
                Err(e) => error!(recipients = who, error = ?e, "[booking_reminder] sweep failed"),
            }
        }
    }
}

const SUPERSEDE_HOUR: &str = "
    UPDATE notifications h SET read_at = now()
     WHERE h.notif_type = $1
       AND h.read_at IS NULL
       AND EXISTS (SELECT 1 FROM notifications s
                    WHERE s.notif_type = $2
                      AND s.recipient_user_id = h.recipient_user_id
                      AND s.reference_id = h.reference_id)";

/// The 30-minute reminder replaces the 1-hour one, so the bell shows one unread reminder per booking.
async fn supersede_hour_reminders(pool: &PgPool) {
    if let Err(e) = sqlx::query(SUPERSEDE_HOUR)
        .bind(NotifType::BookingReminder.as_str())
        .bind(NotifType::BookingReminderSoon.as_str())
        .execute(pool)
        .await
    {
        error!(error = ?e, "[booking_reminder] supersede failed");
    }
}

/// Keeps reminders whose booking still stands or has already started (history). Every cancel
/// path sets the slot's status, so one sweep here covers them all.
const WITHDRAW_CANCELLED: &str = "
    DELETE FROM notifications n
     WHERE n.notif_type IN ($1, $2)
       AND n.reference_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM lawyer_time_slots s
                        WHERE s.id = n.reference_id
                          AND (s.status = 'booked' OR s.start_time <= now()))";

async fn withdraw_cancelled(pool: &PgPool) {
    match sqlx::query(WITHDRAW_CANCELLED)
        .bind(NotifType::BookingReminder.as_str())
        .bind(NotifType::BookingReminderSoon.as_str())
        .execute(pool)
        .await
    {
        Ok(r) if r.rows_affected() > 0 => {
            info!(
                withdrawn = r.rows_affected(),
                "[booking_reminder] reminders withdrawn"
            )
        }
        Ok(_) => {}
        Err(e) => error!(error = ?e, "[booking_reminder] withdraw failed"),
    }
}
