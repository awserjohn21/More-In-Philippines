-- Receipt for the lawyer's watermarked-copy download: when it was first and last fetched and
-- how many times, so the lawyer's status and the Host's review panel can show it was collected.
-- Idempotent: safe to re-run.

ALTER TABLE public.affidavit_screening_submissions
    ADD COLUMN IF NOT EXISTS watermark_fetched_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.affidavit_screening_submissions
    ADD COLUMN IF NOT EXISTS watermark_last_fetched_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.affidavit_screening_submissions
    ADD COLUMN IF NOT EXISTS watermark_fetch_count INTEGER NOT NULL DEFAULT 0;
