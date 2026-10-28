-- Slot reservation holds: prevent double-booking races.
-- Introduces a short-lived 'pending' hold that a client claims BEFORE paying, an
-- expiry column, and a partial unique index that makes claiming a slot atomic even
-- under true concurrency. Idempotent: safe to run on an existing auto_db.

-- 1. Allow a transient 'pending' hold alongside booked/unavailable/cancelled.
DO $$ BEGIN
  ALTER TABLE public.lawyer_time_slots
    DROP CONSTRAINT IF EXISTS lawyer_time_slots_status_check;
  ALTER TABLE public.lawyer_time_slots
    ADD CONSTRAINT lawyer_time_slots_status_check
    CHECK ((status)::text = ANY (ARRAY['booked', 'unavailable', 'cancelled', 'pending']));
END $$;

-- 2. Expiry for a pending hold (NULL for booked/cancelled/unavailable rows).
ALTER TABLE public.lawyer_time_slots
  ADD COLUMN IF NOT EXISTS reserved_until TIMESTAMP WITH TIME ZONE;

-- 3a. Resolve any pre-existing exact double-books before the unique index is created
--     (otherwise index creation would fail on the duplicate rows). First booking wins:
--     keep the lowest id per (lawyer_id, start_time, end_time), cancel the rest.
WITH ranked AS (
  SELECT id, ROW_NUMBER() OVER (
    PARTITION BY lawyer_id, start_time, end_time
    ORDER BY id
  ) AS rn
  FROM public.lawyer_time_slots
  WHERE status IN ('booked', 'pending')
)
UPDATE public.lawyer_time_slots s
  SET status = 'cancelled', updated_at = now()
  FROM ranked
  WHERE s.id = ranked.id AND ranked.rn > 1;

-- 3b. Atomic guard: at most one *active* claim (booked or pending) per exact slot.
--     'cancelled' rows are excluded so a released or expired slot can be re-claimed.
--     'unavailable' blocks live in calendar_events, not here, so they don't collide.
CREATE UNIQUE INDEX IF NOT EXISTS ux_lawyer_slot_active
  ON public.lawyer_time_slots (lawyer_id, start_time, end_time)
  WHERE status IN ('booked', 'pending');
