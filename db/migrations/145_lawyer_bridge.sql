-- 145_lawyer_bridge.sql
-- Lawyer-run BTC Lightning -> XBT Lightning bridge (Lightning Fork bridgerpc). MoreInLaw holds no money: it keeps a
-- quote-only bridge code and an invoice-only key for the lawyer's receiving node, makes a BOLT11 there per booking,
-- asks the lawyer's bridge for a quote, and marks the row paid when the XBT invoice settles.
-- Bridge rows live in btcpay_onchain_payments (like BOLT12, 144): bridge_hold_invoice IS NOT NULL, watch_status NULL.
-- Additive only. Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

CREATE TABLE IF NOT EXISTS public.lawyer_bridge_settings (
    lawyer_id             integer PRIMARY KEY REFERENCES public.lawyer_profiles(user_id) ON DELETE CASCADE,
    enabled               boolean NOT NULL DEFAULT FALSE,
    bridge_code_enc       bytea NOT NULL,          -- quote-only lfbridge: code (url + cert pin inside)
    recv_node_url         text NOT NULL,           -- lawyer's receiving Fork node REST, https:// or .onion
    recv_tls_cert_sha256  text,                    -- colon hex; required unless onion
    recv_invoice_macaroon_enc bytea NOT NULL,      -- invoices:read + invoices:write only
    last_health_check_at  timestamptz,             -- last /v2/bridge/info that answered open
    updated_at            timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT lawyer_bridge_settings_cert_check CHECK (
        (recv_tls_cert_sha256 IS NOT NULL AND recv_tls_cert_sha256 ~ '^([0-9A-F]{2}:){31}[0-9A-F]{2}$')
        OR (recv_tls_cert_sha256 IS NULL AND recv_node_url ~ '^https?://[a-z2-7]{56}\.onion(:[0-9]+)?/?$'))
);

ALTER TABLE public.btcpay_onchain_payments
    ADD COLUMN IF NOT EXISTS bridge_hold_invoice text,     -- BTC hold invoice the client pays
    ADD COLUMN IF NOT EXISTS bridge_xbt_invoice text,      -- lawyer's XBT BOLT11 the bridge pays
    ADD COLUMN IF NOT EXISTS bridge_incoming_msat bigint,  -- client pays (BTC)
    ADD COLUMN IF NOT EXISTS bridge_outgoing_msat bigint,  -- lawyer receives (XBT)
    ADD COLUMN IF NOT EXISTS bridge_spread numeric(6,5),
    ADD COLUMN IF NOT EXISTS bridge_cltv_delta integer,
    ADD COLUMN IF NOT EXISTS bridge_status text,
    ADD COLUMN IF NOT EXISTS settled_at timestamptz;

ALTER TABLE public.btcpay_onchain_payments
    DROP CONSTRAINT IF EXISTS btcpay_onchain_payments_bridge_status_check;
ALTER TABLE public.btcpay_onchain_payments
    ADD CONSTRAINT btcpay_onchain_payments_bridge_status_check
        CHECK (bridge_status IS NULL OR bridge_status IN ('quoted','funded','paid','expired','refunded','failed'));

-- A bridge row is never watched on-chain, always carries its hash, and is never forwarded by the platform.
ALTER TABLE public.btcpay_onchain_payments
    DROP CONSTRAINT IF EXISTS btcpay_onchain_payments_bridge_fields_check;
ALTER TABLE public.btcpay_onchain_payments
    ADD CONSTRAINT btcpay_onchain_payments_bridge_fields_check
        CHECK (bridge_hold_invoice IS NULL OR (watch_status IS NULL AND payment_hash IS NOT NULL
           AND bridge_status IS NOT NULL AND forwarded IS TRUE));

ALTER TABLE public.btcpay_onchain_payments DROP CONSTRAINT IF EXISTS btcpay_onchain_payments_paid_via_check;
ALTER TABLE public.btcpay_onchain_payments ADD CONSTRAINT btcpay_onchain_payments_paid_via_check
    CHECK (paid_via IS NULL OR paid_via IN ('onchain', 'lightning', 'bridge'));

-- The watcher's scan of open bridge rows (quoted = waiting for the client, funded = client paid, XBT leg pending).
CREATE INDEX IF NOT EXISTS ix_btcpay_onchain_payments_bridge_open
    ON public.btcpay_onchain_payments (id) WHERE bridge_status IN ('quoted','funded');