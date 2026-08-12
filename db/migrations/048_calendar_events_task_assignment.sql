-- 048_calendar_events_task_assignment.sql
--
-- Adds assignee/creator columns to calendar_events so a row can represent a task a Host
-- (super_admin) assigns to a Paralegal, not just a self-owned unavailable slot or note.
--
-- owner_user_id keeps its existing meaning: "whose calendar this row appears on". For a
-- task, that IS the assignee -- this deliberately keeps the existing own-calendar query
-- shape (`WHERE owner_user_id = claims.user_id`) working unmodified for paralegals reading
-- their own schedule, self-created or assigned alike.
--
-- assignee_user_id duplicates owner_user_id for task rows. It exists so the UI/backend can
-- tell "my own event" apart from "a task assigned to me" without inferring it from
-- event_type alone, and so a Host can query/join by assignee directly.
--
-- created_by_user_id distinguishes the actor: for a self-created personal event it equals
-- owner_user_id; for a Host-assigned task it is the Host's id. This is what edit-rights
-- checks key off (a Host may edit/delete only tasks they created, never a paralegal's own
-- personal event -- see authentication::calendar_task_guard).
--
-- Backfilled NOT NULL: every existing row is self-created, so created_by_user_id = the
-- existing owner_user_id for all of them.
--
-- FK actions follow the account-deletion-integrity convention from 022: created_by_user_id
-- is an actor reference (SET NULL -- the task record outlives a deleted Host). assignee_user_id
-- is also SET NULL for the same reason; in practice a deleted paralegal's task rows are
-- already removed via owner_user_id's existing CASCADE (set by 022), so this only matters
-- if that ever changes.
--
-- task_status is added here but constrained (CHECK against event_type/assignee) in the
-- follow-up migration 049, kept separate so the additive column change and the
-- constraint-narrowing change are independently reviewable/revertable.
--
-- Migration numbers 048/049 allocated via issue #253 (cross-branch migration registry) --
-- see webrtc/docs/Change-Code-docs.md for the allocation table.

ALTER TABLE public.calendar_events
    ADD COLUMN IF NOT EXISTS assignee_user_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS created_by_user_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS task_status VARCHAR(20);

UPDATE public.calendar_events
SET created_by_user_id = owner_user_id
WHERE created_by_user_id IS NULL;

ALTER TABLE public.calendar_events
    ALTER COLUMN created_by_user_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_calendar_events_assignee ON public.calendar_events (assignee_user_id);
CREATE INDEX IF NOT EXISTS idx_calendar_events_created_by ON public.calendar_events (created_by_user_id);