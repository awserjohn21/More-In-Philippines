-- 137_screening_form_downloaded_at.sql
--
-- When a lawyer first saves an approved pro bono form's files, so the attorney portal can show
-- which forms are still unsaved before the retention sweep clears form_data. NULL means not
-- downloaded yet. Set once by the stamp endpoint and never cleared, so re-downloading a saved
-- form does not reset its time.
-- Idempotent: safe to re-run.

ALTER TABLE public.screening_submissions ADD COLUMN IF NOT EXISTS form_downloaded_at timestamptz;
