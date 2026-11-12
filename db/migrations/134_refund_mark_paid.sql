-- 134_refund_mark_paid.sql
--
-- Refunds for payments the client made on-chain or over XBTPay Lightning. The client pastes
-- where the refund should go, the lawyer is told, pays it from their own wallet and says it was
-- sent. That closes the refund: MoreInLaw takes the lawyer's word, never checks the chain or the
-- invoice for these refunds, asks the client nothing, and never holds the money.
-- Old Lightning refunds (an invoices row, paid through the lawyer's LNURL mint) are untouched.
-- Re-runnable.

-- How a btcpay_onchain_payments row was paid, so a refund knows whether to ask the client for an
-- address or for a Lightning invoice. XBTPay answers it per poll today and nothing stored it.
ALTER TABLE public.btcpay_onchain_payments
    ADD COLUMN IF NOT EXISTS paid_via TEXT;

ALTER TABLE public.btcpay_onchain_payments
    DROP CONSTRAINT IF EXISTS btcpay_onchain_payments_paid_via_check;
ALTER TABLE public.btcpay_onchain_payments
    ADD CONSTRAINT btcpay_onchain_payments_paid_via_check
        CHECK (paid_via IS NULL OR paid_via IN ('onchain', 'lightning'));

-- Static-address requests (the watcher's rows) are on-chain by construction.
UPDATE public.btcpay_onchain_payments
   SET paid_via = 'onchain'
 WHERE watch_status IS NOT NULL AND paid_via IS NULL;

-- Exactly what the client pasted: an XBT address or a Lightning invoice. Not parsed.
ALTER TABLE public.refund_requests
    ADD COLUMN IF NOT EXISTS refund_destination TEXT;

-- needs_client_destination -> pending (destination given, lawyer told) -> settled (the lawyer
-- said it was sent). awaiting_original_confirmation: the original static payment was seen but not
-- yet confirmed when the booking was cancelled; it becomes needs_client_destination or pending when
-- the payment confirms, or cancelled when the payment request expires. The old five values stay for
-- the LNURL rail.
ALTER TABLE public.refund_requests
    DROP CONSTRAINT IF EXISTS rr_status_check;
ALTER TABLE public.refund_requests
    ADD CONSTRAINT rr_status_check
        CHECK (status IN ('needs_client_lightning_address', 'pending', 'awaiting_payment',
                          'settled', 'cancelled',
                          'needs_client_destination', 'awaiting_original_confirmation'));
