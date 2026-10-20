-- Migration 003: UTC timestamps for bookings
--
-- Converts the timezone-naive columns on lawyer_time_slots from
-- `timestamp without time zone` to `timestamp with time zone` (timestamptz).
-- Existing naive values are assumed to already represent UTC instants (the
-- app has always sent local-time-stripped-of-offset strings, which is
-- exactly a UTC value with the label removed), so the conversion
-- reinterprets them `AT TIME ZONE 'UTC'` rather than shifting the clock.
--
-- Idempotent: safe to run on an existing auto_db (skips if already timestamptz).

DO $$
BEGIN
    IF (SELECT data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'lawyer_time_slots' AND column_name = 'start_time')
       = 'timestamp without time zone' THEN
        ALTER TABLE public.lawyer_time_slots
            ALTER COLUMN start_time TYPE timestamptz USING start_time AT TIME ZONE 'UTC',
            ALTER COLUMN end_time   TYPE timestamptz USING end_time   AT TIME ZONE 'UTC',
            ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
            ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';
    END IF;
END $$;
