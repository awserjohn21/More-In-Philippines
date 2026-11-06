-- 125_onchain_static_address.sql
--
-- Groundwork for on-chain payments to the static address in a lawyer's profile
-- (lawyer_payment_methods.onchain_address), confirmed by the paywall's watcher against the
-- platform's private Electrum server. Replaces on-chain Method 2 (the lawyer's own BTCPay store).
--
-- Additive or loosening only: existing BTCPay rows and code paths keep working unchanged.
-- New-flow rows are the ones with watch_status set; BTCPay rows leave it NULL and the watcher
-- never looks at them. Safe to run twice.

-- A static address is shared by every booking for that lawyer, so it can't be unique.
ALTER TABLE public.btcpay_onchain_payments
    DROP CONSTRAINT IF EXISTS btcpay_onchain_payments_address_key;

-- New-flow rows have no BTCPay invoice. The UNIQUE on this column stays: NULLs don't collide.
ALTER TABLE public.btcpay_onchain_payments
    ALTER COLUMN btcpay_invoice_id DROP NOT NULL;

ALTER TABLE public.btcpay_onchain_payments
    -- The exact amount this booking must pay (the fee minus a small per-booking offset), so two
    -- open bookings to the same address can always be told apart.
    ADD COLUMN IF NOT EXISTS expected_amount_sats BIGINT,
    -- Which output of txid paid the request.
    ADD COLUMN IF NOT EXISTS vout INTEGER,
    ADD COLUMN IF NOT EXISTS confirmations INTEGER NOT NULL DEFAULT 0,
    -- Chain height when the request was made. Confirmed transactions at or below it are older
    -- payments to the same address and never match.
    ADD COLUMN IF NOT EXISTS created_height INTEGER,
    -- The client's pending hold in lawyer_time_slots, extended when the payment is seen.
    ADD COLUMN IF NOT EXISTS slot_id BIGINT,
    -- awaiting -> seen (in mempool or a block) -> confirmed; awaiting -> expired.
    ADD COLUMN IF NOT EXISTS watch_status TEXT;

DO $$ BEGIN
    ALTER TABLE public.btcpay_onchain_payments
        ADD CONSTRAINT btcpay_onchain_payments_watch_status_check
            CHECK (watch_status IN ('awaiting', 'seen', 'confirmed', 'expired'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- A watched row without its amount or start height could match the wrong payment. And it must
-- be forwarded = TRUE from the start: the client paid the lawyer directly, and the custodial
-- onchain_payment_forwarder pays out any row that is paid but not forwarded, which here would
-- pay the lawyer a second time from the platform wallet.
DO $$ BEGIN
    ALTER TABLE public.btcpay_onchain_payments
        ADD CONSTRAINT btcpay_onchain_payments_watched_fields_check
            CHECK (watch_status IS NULL
                   OR (expected_amount_sats IS NOT NULL
                       AND created_height IS NOT NULL
                       AND forwarded IS TRUE));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- One transaction output can fund only one booking.
CREATE UNIQUE INDEX IF NOT EXISTS ux_btcpay_onchain_payments_txid_vout
    ON public.btcpay_onchain_payments (txid, vout)
    WHERE txid IS NOT NULL AND vout IS NOT NULL;

-- Two open requests to the same address never share an amount. Also serves the watcher's
-- "open requests" scan.
CREATE UNIQUE INDEX IF NOT EXISTS ux_btcpay_onchain_payments_open_address_amount
    ON public.btcpay_onchain_payments (address, expected_amount_sats)
    WHERE watch_status IN ('awaiting', 'seen');
