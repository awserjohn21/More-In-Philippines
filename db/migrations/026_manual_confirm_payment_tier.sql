-- Manual-confirm Lightning tier: lawyer-gated booking confirmation.
--
-- The lud16_manual_confirm payment tier proves payment via a client-submitted
-- Lightning preimage rather than something the server independently polled
-- (unlike LUD-21/BTCPay, which are already server-verified). Bookings paid via
-- that tier now land as attorney_confirmed = false ("pending") until the lawyer
-- reviews and accepts, instead of auto-confirming like every other tier.
--
-- payment_tier / lightning_payment_hash let the lawyer's confirm UI display the
-- invoice's payment hash for manual cross-checking against their own wallet's
-- payment history — both are NULL for every other tier and for pre-existing rows.
--
-- Idempotent: safe to run on an existing auto_db.

ALTER TABLE public.lawyer_time_slots
    ADD COLUMN IF NOT EXISTS payment_tier varchar(32),
    ADD COLUMN IF NOT EXISTS lightning_payment_hash text;
