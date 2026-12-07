-- 139_refund_settle_on_mark_paid.sql
--
-- A hand-paid on-chain refund now closes when the lawyer presses "I have paid this refund", as a
-- Lightning one always did: the paywall no longer follows the payment on the chain (136). Any
-- refund still on 136's marked_paid or confirming would never move again, so it is settled here,
-- dated from when the lawyer said it was paid. No notification: these are test rows from before
-- the change. Data only; the two statuses and 136's watch columns stay one more deploy so the
-- rollback image still runs, and are dropped by a later migration.
-- Idempotent: safe to re-run.

UPDATE public.refund_requests
   SET status = 'settled',
       settled_at = COALESCE(settled_at, marked_paid_at, now()),
       updated_at = now()
 WHERE status IN ('marked_paid', 'confirming');
