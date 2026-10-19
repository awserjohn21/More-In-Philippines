-- 049_calendar_events_task_status_check.sql
--
-- Widens calendar_events.event_type to add 'task' (alongside the existing 'unavailable'
-- and 'note'), and constrains the task_status column added by 048.
--
-- task_status is NULL for every non-task row and one of pending/in_progress/done for a
-- task row -- calendar_events_task_status_requires_type enforces that pairing so a task
-- can never exist without a status/assignee, and a non-task row can never carry a stray
-- status.
--
-- Must run after 048_calendar_events_task_assignment.sql (needs assignee_user_id/
-- task_status to exist). Idempotent: DROP/re-ADD under the same constraint name for the
-- widened CHECK; duplicate_object guard on the two new CHECKs so re-running is a no-op.

ALTER TABLE public.calendar_events
    DROP CONSTRAINT IF EXISTS calendar_events_event_type_check;
ALTER TABLE public.calendar_events
    ADD CONSTRAINT calendar_events_event_type_check
        CHECK ((event_type)::text = ANY ((ARRAY['unavailable', 'note', 'task']::character varying[])::text[]));

DO $$ BEGIN
    ALTER TABLE public.calendar_events
        ADD CONSTRAINT calendar_events_task_status_check
            CHECK (task_status IS NULL OR task_status IN ('pending', 'in_progress', 'done'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
    ALTER TABLE public.calendar_events
        ADD CONSTRAINT calendar_events_task_status_requires_type
            CHECK (
                (event_type = 'task' AND task_status IS NOT NULL AND assignee_user_id IS NOT NULL)
                OR (event_type <> 'task' AND task_status IS NULL)
            );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;