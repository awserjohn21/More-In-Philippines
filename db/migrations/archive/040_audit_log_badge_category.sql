-- Widen audit_logs.category to accept 'badge'.
--
-- services/badge_issuance.rs logs 'badge.issued' / 'badge.reissued' under
-- category 'badge', which 012_audit_logs.sql never allowed. Because log_event()
-- is fire-and-forget (it swallows its own errors so logging can never break a
-- request), every badge audit event was rejected by the CHECK at INSERT and only
-- surfaced as an ERROR line in the backend log -- the account-lifecycle event
-- that badges are tied to went unrecorded.
--
-- Kept as its own category rather than folded into 'account_admin' so badge
-- issuance stays independently queryable in ServerLogsPage's category filter.
--
-- Idempotent: safe to run on an existing auto_db. CREATE TABLE IF NOT EXISTS
-- cannot retrofit a constraint onto an already-created table, so this drops and
-- re-adds it explicitly.

DO $$ BEGIN
  ALTER TABLE public.audit_logs
    DROP CONSTRAINT IF EXISTS audit_logs_category_check;

  ALTER TABLE public.audit_logs
    ADD CONSTRAINT audit_logs_category_check
    CHECK (category IN ('auth', 'account_admin', 'ticket', 'sla', 'badge', 'other'));
EXCEPTION
  WHEN undefined_table THEN
    RAISE NOTICE 'audit_logs does not exist yet; 012_audit_logs.sql will create it with the widened CHECK';
END $$;
