-- Payment-proof screenshot fallback for the lud16_manual_confirm tier.
--
-- Some client wallets (e.g. Wallet of Satoshi) never expose a payment
-- preimage to the payer, making the preimage self-report path in
-- 026_manual_confirm_payment_tier.sql impossible to complete honestly. This
-- adds an alternative: the client uploads a screenshot of their payment
-- (stored in S3, key only, same pattern as screening_submissions'
-- certificate_key) and the lawyer reviews it via the existing
-- confirm_booking/decline_booking actions.
--
-- Idempotent: safe to run on an existing auto_db.

ALTER TABLE public.lawyer_time_slots
    ADD COLUMN IF NOT EXISTS payment_proof_key text;
