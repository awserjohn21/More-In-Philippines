-- Tracks how many times a submission has been requeued after being found stuck at
-- 'running' on startup (i.e. abandoned by a crashed/restarted process instance).
-- Lets startup reconciliation cap retries instead of looping a poison submission
-- forever across every future restart. Idempotent: safe to run on an existing auto_db.

ALTER TABLE public.screening_submissions
  ADD COLUMN IF NOT EXISTS requeue_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.affidavit_screening_submissions
  ADD COLUMN IF NOT EXISTS requeue_count INTEGER NOT NULL DEFAULT 0;
