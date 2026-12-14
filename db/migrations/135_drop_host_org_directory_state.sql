-- Drops host_org_directory_state (070), retired by 109.
--
-- It recorded the kind-30778 directory entry each Host used to sign for itself with the maintainer
-- key. Since 109 only the maintainer instance signs those entries, and it records them per
-- organization in host_organizations.directory_event_id / directory_published_at. Nothing in
-- src-rust (or paywall) reads or writes this table, so the previous release's image still runs
-- after the drop.
--
-- Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

DROP TABLE IF EXISTS public.host_org_directory_state;
