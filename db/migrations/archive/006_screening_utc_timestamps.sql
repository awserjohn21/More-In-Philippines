-- Migration 006: UTC timestamps for screening and approval tables
--
-- Converts the timezone-naive columns on affidavit_screening_submissions,
-- screening_submissions and approval from `timestamp without time zone` to
-- `timestamp with time zone` (timestamptz). Existing naive values are
-- assumed to already represent UTC instants, so the conversion
-- reinterprets them `AT TIME ZONE 'UTC'` rather than shifting the clock.
-- Mirrors 003_utc_timestamps.sql / 004_payment_utc_timestamps.sql /
-- 005_probono_utc_timestamps.sql.
--
-- Idempotent: safe to run on an existing auto_db (skips if already timestamptz).
-- Unlike 004/005, these three tables are created by webrtc/db/dump.sql (there is
-- no Rust table-init function), so there is no embedded self-heal block in Rust —
-- dump.sql carries the tz-aware column types for fresh databases and this
-- migration converts existing ones.

DO $$
BEGIN
    IF (SELECT data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'affidavit_screening_submissions' AND column_name = 'created_at')
       = 'timestamp without time zone' THEN
        ALTER TABLE public.affidavit_screening_submissions
            ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
            ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';
    END IF;
END $$;

DO $$
BEGIN
    IF (SELECT data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'screening_submissions' AND column_name = 'created_at')
       = 'timestamp without time zone' THEN
        ALTER TABLE public.screening_submissions
            ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
            ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';
    END IF;
END $$;

DO $$
BEGIN
    IF (SELECT data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'approval' AND column_name = 'created_at')
       = 'timestamp without time zone' THEN
        ALTER TABLE public.approval
            ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
            ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';
    END IF;
END $$;
