-- Widen audit_logs.category to accept 'session'.
--
-- The conference room now records privilege-relevant actions that leave no other trace:
-- a recording of a privileged consultation being started, stopped, downloaded or
-- discarded, and a session document being created, downloaded or presented. Recordings
-- are device-local by design and never reach the server, so a client-reported event is
-- the only record that one existed at all.
--
-- Kept as its own category rather than folded into 'other' so room activity stays
-- independently filterable in ServerLogsPage, and so a compliance query does not have to
-- sift it out of the calendar-task events that already live under 'other'.
--
-- Because log_event() is fire-and-forget -- it swallows its own errors so logging can
-- never break a request -- a category missing from this CHECK is silently dropped at
-- INSERT and surfaces only as an "[AUDIT] failed to write" ERROR line. That already
-- happened once with 'badge' (see 040), which is why this migration exists at all rather
-- than the value simply being used in Rust.
--
-- Idempotent: safe to run on an existing auto_db. CREATE TABLE IF NOT EXISTS cannot
-- retrofit a constraint onto an already-created table, so this drops and re-adds it.

DO $$ BEGIN
  ALTER TABLE public.audit_logs
    DROP CONSTRAINT IF EXISTS audit_logs_category_check;

  ALTER TABLE public.audit_logs
    ADD CONSTRAINT audit_logs_category_check
    CHECK (category IN ('auth', 'account_admin', 'ticket', 'sla', 'badge', 'session', 'other'));
EXCEPTION
  WHEN undefined_table THEN
    RAISE NOTICE 'audit_logs does not exist yet; 012_audit_logs.sql will create it, and this CHECK must be re-applied afterwards';
END $$;
