-- Widen audit_logs.category to accept 'attachment'.
--
-- services/attachment_lifecycle.rs ('attachment.withdrawn', 'attachment.erased') and
-- api/blossom.rs ('attachment.restored') have been logging under 'other' since AD-101
-- Phase 6, with matching comments deferring this until both the sweeper and the
-- self-service restore path existed. They both do now, and the Phase 6 recovery
-- panel turns restore into a bulk, user-initiated action -- a single "Restore all"
-- click can emit dozens of audit rows, all currently landing in the undifferentiated
-- 'other' bucket alongside everything else uncategorised, which makes them
-- unqueryable in practice. ISO/IEC 27002:2022 A.8.10 expects deletion events
-- independently recorded.
--
-- Because log_event() is fire-and-forget, a category missing from this CHECK
-- silently drops the event -- this exact failure already happened once with
-- 'badge' (fixed by 040_audit_log_badge_category.sql).
--
-- Idempotent: safe to run on an existing auto_db. Drops and re-adds the
-- constraint explicitly, same pattern as 040.

DO $$ BEGIN
  ALTER TABLE public.audit_logs
    DROP CONSTRAINT IF EXISTS audit_logs_category_check;

  ALTER TABLE public.audit_logs
    ADD CONSTRAINT audit_logs_category_check
    CHECK (category IN ('auth', 'account_admin', 'ticket', 'sla', 'badge', 'attachment', 'other'));
EXCEPTION
  WHEN undefined_table THEN
    RAISE NOTICE 'audit_logs does not exist yet; 012_audit_logs.sql will create it with the widened CHECK';
END $$;
