-- Repairs 082 on a database that never ran it: lawyer_approval_requests.previously_approved.
--
-- Production was created from webrtc/db/prod-schema.sql, whose list of applied migrations skipped
-- 082, and 082 was archived (db/migrations/archive/) before production could run it -- so no deploy
-- ever added the column. Every lawyer approval then failed with a 500 ("column previously_approved
-- of relation lawyer_approval_requests does not exist"), and so did the inactive-lawyer cleanup.
-- Applied by hand on the production VM on 2026-10-30 (backed up first); this file records it, so
-- deploy-migrate.sh runs it as a no-op there and any other database ends up the same.
--
-- Only the column and the latch backfill from 082 are repeated. 082's users <-> lawyer table sync
-- triggers are deliberately left out: 103 dropped those triggers with the users columns they read.
-- The latch is "approved at least once", so a lawyer approved now, or revoked after an approval,
-- starts true; everyone else starts false.
--
-- Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

ALTER TABLE public.lawyer_approval_requests
    ADD COLUMN IF NOT EXISTS previously_approved BOOLEAN NOT NULL DEFAULT false;

UPDATE public.lawyer_approval_requests
   SET previously_approved = true
 WHERE NOT previously_approved
   AND (approval_status = 'approved' OR verification_status IN ('revoked', 'compromised'));
