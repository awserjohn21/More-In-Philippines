-- Migration 043: UTC timestamp for invoices.last_forward_attempt
--
-- invoices.last_forward_attempt was added (in webrtc/src-rust/paywall/src/database.rs)
-- as a plain `timestamp without time zone` column and was missed by
-- 004_payment_utc_timestamps.sql, which converted every other payment
-- timestamp column to timestamptz. Existing naive values are assumed to
-- already represent UTC instants, so the conversion reinterprets them
-- `AT TIME ZONE 'UTC'` rather than shifting the clock.
--
-- Idempotent: safe to run on an existing auto_db (skips if already timestamptz).
-- Also embedded (idempotently) in webrtc/src-rust/paywall/src/database.rs
-- (Database::init) so a running dev environment self-heals on startup.

DO $$
BEGIN
    IF (SELECT data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'invoices' AND column_name = 'last_forward_attempt')
       = 'timestamp without time zone' THEN
        ALTER TABLE public.invoices
            ALTER COLUMN last_forward_attempt TYPE timestamptz USING last_forward_attempt AT TIME ZONE 'UTC';
    END IF;
END $$;
