-- 009_calendar_event_type.sql
--
-- Adds event_type column to calendar_events to distinguish between:
--   'unavailable' — blocks client booking availability (current behavior)
--   'note' — personal reminder/annotation, visible only to owning lawyer, does not block booking
--
-- Backward-compatible: existing rows default to 'unavailable' so booking logic unchanged.
-- This must run after 008_calendar_events.sql.

ALTER TABLE public.calendar_events
    ADD COLUMN IF NOT EXISTS event_type VARCHAR(20) NOT NULL DEFAULT 'unavailable'
    CONSTRAINT calendar_events_event_type_check CHECK (event_type IN ('unavailable', 'note'));
