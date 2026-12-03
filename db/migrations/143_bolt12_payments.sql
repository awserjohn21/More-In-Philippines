-- 143_bolt12_payments.sql
--
-- Adds BOLT12 Lightning offer payment columns to btcpay_onchain_payments so a client can pay a
-- lawyer's BOLT12 offer directly and prove payment with the preimage receipt. A BOLT12 row is
-- recognised by bolt12_invoice IS NOT NULL (with btcpay_invoice_id NULL, address '' and
-- watch_status NULL). payment_hash is stored as 64 lowercase hex characters and uniquely identifies
-- a BOLT12 payment; receipt_preimage records the matching 64-char hex preimage once verified.
-- Additive only. Idempotent: safe to re-run.

ALTER TABLE public.btcpay_onchain_payments
    ADD COLUMN IF NOT EXISTS bolt12_invoice text,
    ADD COLUMN IF NOT EXISTS payment_hash text,
    ADD COLUMN IF NOT EXISTS receipt_preimage text;

ALTER TABLE public.btcpay_onchain_payments
    DROP CONSTRAINT IF EXISTS btcpay_onchain_payments_payment_hash_check;
ALTER TABLE public.btcpay_onchain_payments
    ADD CONSTRAINT btcpay_onchain_payments_payment_hash_check
        CHECK (payment_hash IS NULL OR payment_hash ~ '^[0-9a-f]{64}$');

CREATE UNIQUE INDEX IF NOT EXISTS btcpay_onchain_payments_payment_hash_key
    ON public.btcpay_onchain_payments (payment_hash)
    WHERE payment_hash IS NOT NULL;
