-- 142_room_admissions_session_epoch.sql
--
-- A lawyer's room is reused by every client, one session after another, and its session
-- documents were open to anyone whose booking window was open (15 minutes before its start).
-- The next client could therefore read and edit the previous client's live session (audit H-04).
-- Documents now open only for the lawyer or someone the lawyer admitted in the session running
-- now, so an admission records which session (rooms.session_epoch) it was given in.
--
-- NULL on rows written before this column: they never match a session, so anyone mid-call at
-- deploy knocks once more, and the rows expire on their own 12-hour TTL. Re-runnable; additive
-- only.

ALTER TABLE public.room_admissions
    ADD COLUMN IF NOT EXISTS session_epoch integer;
