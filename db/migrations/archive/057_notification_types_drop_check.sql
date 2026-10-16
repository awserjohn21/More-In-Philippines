-- 057_notification_types_drop_check.sql
--
-- Drops notifications_notif_type_check (added by 053) instead of widening it again.
--
-- Why drop rather than widen: this release adds four notif_type values
-- (probono_rejected, manual_verified, manual_rejected, onchain_success) on top of 053's
-- probono_approved/payment_verified, and every future notification type would need
-- another migration + dump.sql mirror. That is the same drift CLAUDE.md documents for
-- audit_logs.category (the `badge` value shipped in code without the CHECK, fixed by
-- 040) -- except the failure mode here is worse: services::notifications::
-- create_notification is deliberately NOT fire-and-forget, so an unlisted notif_type
-- fails the INSERT and rolls back the approval / booking / decline it was attached to.
-- A missing CHECK value takes down the whole request, not just the notification.
--
-- What replaces the guarantee: notif_type is never user input -- every call site passes
-- a hardcoded literal -- so it is now a Rust `NotifType` enum
-- (src-rust/src/components/services/notifications.rs) whose as_str() is the only way to
-- produce the column value. Typos are compile errors, which is strictly stronger than
-- the CHECK was. The one exception is the paywall crate (separate workspace member, no
-- dependency on the main crate) which passes "onchain_success" as a literal; the
-- notif_type allowlist assertion in postman/collections/notifications.json is the
-- backstop for that single site.
--
-- Safe on any DB: DROP CONSTRAINT validates nothing, so unlike ADD CONSTRAINT this
-- cannot fail on pre-existing rows. Destroys no data. Idempotent via IF EXISTS.

ALTER TABLE public.notifications
    DROP CONSTRAINT IF EXISTS notifications_notif_type_check;
