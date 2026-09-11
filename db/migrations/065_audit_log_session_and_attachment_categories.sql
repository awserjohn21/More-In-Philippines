-- Restore 'session' to audit_logs.category alongside 'attachment'.
--
-- Two branches each widened this CHECK independently and neither knew about the other:
-- 055_audit_log_session_category.sql added 'session' (UI/UX-Rework, room session epochs),
-- 061_audit_log_attachment_category.sql added 'attachment' (Blossom attachment lifecycle).
-- Both follow 040's pattern of DROP CONSTRAINT then ADD CONSTRAINT with a full literal list,
-- so whichever replays last silently discards the other's category. Migrations replay in
-- sort -V order, which makes 061 the winner and drops 'session' on every fresh CI database
-- and on any live DB that applied both.
--
-- The damage is invisible without this. log_event() is fire-and-forget by design, so a
-- rejected insert surfaces only as an '[AUDIT] failed to write audit log entry' line —
-- session events would simply stop being recorded with nothing failing. 061's own header
-- warns about exactly this, citing the 'badge' incident that 040 fixed; the pattern has now
-- caused it a third time, from two branches rather than from code-vs-schema drift.
--
-- The list below is the union of every category any branch currently emits. Adding another
-- means editing this CHECK *and* the mirrored copy in webrtc/db/dump.sql, because CI loads
-- only the dump — a migration alone never reaches it.
--
-- Idempotent: DROP ... IF EXISTS then ADD, same shape as 040 and 061.

DO $$ BEGIN
  ALTER TABLE public.audit_logs
    DROP CONSTRAINT IF EXISTS audit_logs_category_check;

  ALTER TABLE public.audit_logs
    ADD CONSTRAINT audit_logs_category_check
    CHECK (category IN (
      'auth',
      'account_admin',
      'ticket',
      'sla',
      'badge',
      'session',
      'attachment',
      'other'
    ));
EXCEPTION
  WHEN undefined_table THEN
    RAISE NOTICE 'audit_logs does not exist yet; 012_audit_logs.sql will create it';
END $$;
