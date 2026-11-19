-- 136_refund_chain_watch.sql
--
-- A hand-paid on-chain refund now follows the lawyer's payment to the client's address instead of
-- closing on the lawyer's word. The lawyer presses "I have paid this refund" (marked_paid), the
-- paywall's watcher sees a payment to the address (confirming) and the refund settles once it has
-- enough confirmations. Lightning refunds, and addresses the watcher cannot read, still close on
-- the lawyer's word. Re-runnable; additive only.
--
-- refund_watch_from_height is the chain height when the paywall first saw the destination, so a
-- payment mined before the lawyer pressed the button still counts. Only the paywall can read the
-- chain, which is why it stamps it. refund_received_sats is what actually arrived, whatever the
-- amount; the screens show the difference when it is short.

ALTER TABLE public.refund_requests
    ADD COLUMN IF NOT EXISTS destination_given_at timestamptz,
    ADD COLUMN IF NOT EXISTS marked_paid_at timestamptz,
    ADD COLUMN IF NOT EXISTS refund_watch_from_height integer,
    ADD COLUMN IF NOT EXISTS refund_txid text,
    ADD COLUMN IF NOT EXISTS refund_received_sats bigint,
    ADD COLUMN IF NOT EXISTS refund_confirmations integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS refund_confirmations_required integer;

-- Full list: the seven from 134 plus marked_paid and confirming.
ALTER TABLE public.refund_requests
    DROP CONSTRAINT IF EXISTS rr_status_check;
ALTER TABLE public.refund_requests
    ADD CONSTRAINT rr_status_check
        CHECK (status IN ('needs_client_lightning_address', 'pending', 'awaiting_payment',
                          'settled', 'cancelled',
                          'needs_client_destination', 'awaiting_original_confirmation',
                          'marked_paid', 'confirming'));

CREATE INDEX IF NOT EXISTS idx_refund_requests_chain_watch
    ON public.refund_requests (status)
    WHERE status IN ('pending', 'marked_paid', 'confirming');
