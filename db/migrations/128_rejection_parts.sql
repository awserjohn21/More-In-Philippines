-- 128_rejection_parts.sql
--
-- The parts a reviewer asks a rejected lawyer to change: their affidavit, ID card or details. The
-- phone app opens the resubmission at the first of them and keeps everything else, so a lawyer
-- does not redo (and the on-device AI does not recheck) what the reviewer had no problem with.
-- Read only while the lawyer is rejected; every rejection overwrites it, so nothing clears it.
-- Re-runnable.

ALTER TABLE public.lawyer_approval_requests
    ADD COLUMN IF NOT EXISTS rejection_parts text[] NOT NULL DEFAULT '{}';

ALTER TABLE public.lawyer_approval_requests
    DROP CONSTRAINT IF EXISTS lawyer_approval_requests_rejection_parts_check;

ALTER TABLE public.lawyer_approval_requests
    ADD CONSTRAINT lawyer_approval_requests_rejection_parts_check
        CHECK (rejection_parts <@ ARRAY['affidavit', 'id_card', 'details']::text[]);
