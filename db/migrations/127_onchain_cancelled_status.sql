-- 127_onchain_cancelled_status.sql
--
-- Adds 'cancelled' to btcpay_onchain_payments.watch_status (migration 125). A static-address
-- request is cancelled when the client releases its slot hold before paying, which frees its
-- unique amount for the lawyer's next booking at once, instead of keeping it reserved until it
-- expires. Re-runnable: the constraint is dropped, then added with the longer list.

ALTER TABLE public.btcpay_onchain_payments
    DROP CONSTRAINT IF EXISTS btcpay_onchain_payments_watch_status_check;

ALTER TABLE public.btcpay_onchain_payments
    ADD CONSTRAINT btcpay_onchain_payments_watch_status_check
        CHECK (watch_status IN ('awaiting', 'seen', 'confirmed', 'expired', 'cancelled'));
