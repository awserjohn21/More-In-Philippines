-- Migration 002: Attorney-confirmed bookings (hard payment gate)
--
-- Adds the confirmation lifecycle for split payments:
--   * split_payment_sessions gains attorney_confirmed / attorney_declined flags
--     (paywall withholds the meeting link until the attorney confirms).
--   * lawyer_time_slots gains payment_session_id linking a booking to its split
--     payment session (NULL for pro-bono / on-chain / legacy bookings).
--
-- Idempotent: safe to run on an existing auto_db.

-- Guarded: 074 drops split_payment_sessions, so a database built from a schema snapshot taken
-- after that has no such table. Unguarded, this file fails on every fresh replay (CI tolerates
-- it; deploy-migrate.sh does not, and would stop the deploy). 074 removes what this file adds.
DO $$ BEGIN
  IF to_regclass('public.split_payment_sessions') IS NOT NULL THEN
    ALTER TABLE public.split_payment_sessions
        ADD COLUMN IF NOT EXISTS attorney_confirmed boolean DEFAULT false,
        ADD COLUMN IF NOT EXISTS attorney_declined  boolean DEFAULT false;
  END IF;
END $$;

ALTER TABLE public.lawyer_time_slots
    ADD COLUMN IF NOT EXISTS payment_session_id integer;
