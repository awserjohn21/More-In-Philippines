-- 025_calendar_event_title_description.sql
--
-- Adds title + description columns to calendar_events.
--
-- Until now `reason` did double duty as the event's display label (see calendarEventToEvent
-- in webrtc/src/components/Calendar/types.ts, which renders `reason || 'Unavailable'`), and the
-- UI never let a lawyer type it — LawyerCalendar hardcoded one of four boilerplate strings.
-- The event-detail modal needs a real user-entered title and a separate free-text description,
-- so those become their own columns.
--
-- `reason` is deliberately kept: it is still written on create and read by the Nostr mirror.
-- Treat it as legacy free-text; new code reads title/description and falls back to reason.
--
-- Both columns are nullable with no default — pre-existing rows keep rendering via the
-- reason fallback, so this is backward-compatible. Idempotent (IF NOT EXISTS guards).
-- Must run after 008_calendar_events.sql.
--
-- Migration number 025 allocated via issue #253 (cross-branch migration registry).

ALTER TABLE public.calendar_events
    ADD COLUMN IF NOT EXISTS title TEXT,
    ADD COLUMN IF NOT EXISTS description TEXT;

-- Backfill: reason has been standing in for the title since 008, so seed title from it.
-- Guarded on title IS NULL so re-running never clobbers a real user-entered title.
UPDATE public.calendar_events
SET title = reason
WHERE title IS NULL AND reason IS NOT NULL;