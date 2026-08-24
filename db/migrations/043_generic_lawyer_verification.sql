-- Add generic lawyer web verification tracking columns to affidavit_screening_submissions
ALTER TABLE public.affidavit_screening_submissions
    ADD COLUMN IF NOT EXISTS generic_verification_state VARCHAR(20) NOT NULL DEFAULT 'not_applicable',
    ADD COLUMN IF NOT EXISTS generic_verification_matched BOOLEAN,
    ADD COLUMN IF NOT EXISTS generic_verification_confidence DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS generic_verification_source_url TEXT,
    ADD COLUMN IF NOT EXISTS generic_verification_checked_at TIMESTAMPTZ;

-- Backfill pre-existing non-PH submissions so they are queued for verification rather than stuck as 'not_applicable'
UPDATE public.affidavit_screening_submissions
SET generic_verification_state = 'queued',
    updated_at = NOW()
WHERE generic_verification_state = 'not_applicable'
  AND TRIM(UPPER(country)) NOT IN ('PH', 'PHL', 'PHILIPPINES', 'REPUBLIC OF THE PHILIPPINES');
