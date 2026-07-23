-- Migration 006: Attorney confirmation gate for bookings
--
-- Adds a lightweight confirmation mechanism: a lawyer must confirm/decline a booking
-- after it has been paid for (via Lightning or on-chain payment). This does not
-- introduce a new payment model; it's purely a post-payment human review gate.
--
-- Idempotent: safe to run on an existing database.

ALTER TABLE public.lawyer_time_slots
    ADD COLUMN IF NOT EXISTS attorney_confirmed boolean NOT NULL DEFAULT false;

-- Backfill existing 'booked' rows as already-confirmed (they're historical and settled).
UPDATE public.lawyer_time_slots SET attorney_confirmed = true WHERE status = 'booked';
