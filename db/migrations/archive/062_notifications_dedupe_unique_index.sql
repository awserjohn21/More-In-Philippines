-- Guard against duplicate notification rows under concurrent inserts.
--
-- create_notification_once() (paywall/src/services/notifications.rs) used an
-- INSERT ... SELECT ... WHERE NOT EXISTS pattern to dedupe notifications per
-- (recipient_user_id, notif_type, reference_id), but that check-then-insert is not
-- atomic: two concurrent transactions (e.g. two overlapping polls of
-- check_onchain_payment) can both see "no matching row" before either commits its
-- insert, producing two rows for the same event. A DB-level unique index closes
-- that window; the corresponding Rust change moves both create_notification_once
-- (paywall crate) and create_notification (main crate) to
-- INSERT ... ON CONFLICT DO NOTHING so a duplicate is silently absorbed instead of
-- failing the caller's transaction.
--
-- reference_id is nullable and NULLs are never considered equal by a unique index,
-- so this only dedupes rows that actually carry a reference_id -- every current
-- call site does.
--
-- Idempotent: safe to run on an existing auto_db.

CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedupe
    ON public.notifications (recipient_user_id, notif_type, reference_id);
