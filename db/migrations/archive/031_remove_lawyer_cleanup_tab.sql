-- 031_remove_lawyer_cleanup_tab.sql
--
-- The "Inactive Accounts" Super Admin tab (`lawyer_cleanup`) added in migration 024 was a
-- manual review UI for bulk-deleting inactive lawyer accounts. It has been replaced by an
-- unattended background worker (`services::lawyer_cleanup_worker`, gated behind
-- AUTO_LAWYER_CLEANUP_ENABLED) with no admin-facing tab, so the permission rows for a tab
-- key that no longer exists in the frontend's tab universe are now dead data.
--
-- Idempotent: a DELETE with no matching rows is a no-op, safe to re-run.

DELETE FROM public.persona_tab_permissions WHERE tab_key = 'lawyer_cleanup';
