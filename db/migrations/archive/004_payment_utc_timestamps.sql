-- Migration 004: UTC timestamps for paywall invoices and on-chain payments
--
-- Converts the timezone-naive columns on invoices and btcpay_onchain_payments
-- from `timestamp without time zone` to `timestamp with time zone`
-- (timestamptz). Existing naive values are assumed to already represent UTC
-- instants, so the conversion reinterprets them `AT TIME ZONE 'UTC'` rather
-- than shifting the clock. Mirrors 003_utc_timestamps.sql.
--
-- Idempotent: safe to run on an existing auto_db (skips if already timestamptz).
-- Also embedded (idempotently) in webrtc/src-rust/paywall/src/database.rs
-- (Database::init) and webrtc/src-rust/paywall/src/services/btcpay.rs
-- (init_btcpay_onchain_table) so a running dev environment self-heals on startup.

DO $$
BEGIN
    IF (SELECT data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'invoices' AND column_name = 'created_at')
       = 'timestamp without time zone' THEN
        ALTER TABLE public.invoices
            ALTER COLUMN created_at   TYPE timestamptz USING created_at   AT TIME ZONE 'UTC',
            ALTER COLUMN paid_at      TYPE timestamptz USING paid_at      AT TIME ZONE 'UTC',
            ALTER COLUMN forwarded_at TYPE timestamptz USING forwarded_at AT TIME ZONE 'UTC';
    END IF;
END $$;

DO $$
BEGIN
    IF (SELECT data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'btcpay_onchain_payments' AND column_name = 'created_at')
       = 'timestamp without time zone' THEN
        ALTER TABLE public.btcpay_onchain_payments
            ALTER COLUMN last_forward_attempt TYPE timestamptz USING last_forward_attempt AT TIME ZONE 'UTC',
            ALTER COLUMN created_at           TYPE timestamptz USING created_at           AT TIME ZONE 'UTC',
            ALTER COLUMN paid_at              TYPE timestamptz USING paid_at              AT TIME ZONE 'UTC',
            ALTER COLUMN forwarded_at         TYPE timestamptz USING forwarded_at         AT TIME ZONE 'UTC',
            ALTER COLUMN expires_at           TYPE timestamptz USING expires_at           AT TIME ZONE 'UTC';
    END IF;
END $$;
