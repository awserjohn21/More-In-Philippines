-- Migration 005: UTC timestamps for pro bono codes and monthly usage
--
-- Converts the timezone-naive columns on pro_bono_codes and
-- pro_bono_monthly_usage from `timestamp without time zone` to
-- `timestamp with time zone` (timestamptz). Existing naive values are
-- assumed to already represent UTC instants, so the conversion
-- reinterprets them `AT TIME ZONE 'UTC'` rather than shifting the clock.
-- Mirrors 003_utc_timestamps.sql / 004_payment_utc_timestamps.sql.
--
-- Idempotent: safe to run on an existing auto_db (skips if already timestamptz).
-- Also embedded (idempotently) in webrtc/src-rust/paywall/src/database.rs
-- (create_probono_codes_table / create_probono_monthly_usage_table) so a
-- running dev environment self-heals on startup.

DO $$
BEGIN
    IF (SELECT data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'pro_bono_codes' AND column_name = 'created_at')
       = 'timestamp without time zone' THEN
        ALTER TABLE public.pro_bono_codes
            ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
            ALTER COLUMN used_at    TYPE timestamptz USING used_at    AT TIME ZONE 'UTC';
    END IF;
END $$;

DO $$
BEGIN
    IF (SELECT data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'pro_bono_monthly_usage' AND column_name = 'created_at')
       = 'timestamp without time zone' THEN
        ALTER TABLE public.pro_bono_monthly_usage
            ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC';
    END IF;
END $$;
