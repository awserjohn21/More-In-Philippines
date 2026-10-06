-- Drop the columns the on-device ML workers wrote.
--
-- No AI is used in MIL - Online any more. The Gemma ONNX workers that produced these values
-- are deleted in the same change: the certificate classifier
-- (screening_inference.rs / screening_processor.rs) and the affidavit OCR and compliance pass
-- (affidavit_inference.rs / affidavit_processor.rs), about 2,580 lines between them.
--
-- The classifier's output had already been removed from every screen, so these columns were
-- being written and never read. Screening is wholly human now: the reviewing lawyer opens the
-- documents and the form, reads them, and decides.
--
-- What stays, because none of it is machine-produced:
--   status           the human decision (pending / approved / rejected)
--   reviewer_notes   what the reviewer wrote
--   form_data        the applicant's own declaration
--
-- `processing_state` goes with the rest. It tracked the worker's own queue
-- (queued -> running -> completed / failed) and is meaningless with no worker; its CHECK
-- constraint and default drop with the column.
--
-- Additive-safe in the sense that matters for a rollback: the previous image's handlers
-- selected these columns, so an image older than this change cannot run against this schema.
-- Deploy the two together.

ALTER TABLE public.screening_submissions
    DROP COLUMN IF EXISTS classification_label,
    DROP COLUMN IF EXISTS classification_confidence,
    DROP COLUMN IF EXISTS ml_model_version,
    DROP COLUMN IF EXISTS processing_state,
    DROP COLUMN IF EXISTS processing_error,
    DROP COLUMN IF EXISTS requeue_count;

ALTER TABLE public.affidavit_screening_submissions
    DROP COLUMN IF EXISTS classification_label,
    DROP COLUMN IF EXISTS classification_confidence,
    DROP COLUMN IF EXISTS compliance_fields,
    DROP COLUMN IF EXISTS ml_model_version,
    DROP COLUMN IF EXISTS processing_state,
    DROP COLUMN IF EXISTS processing_error,
    DROP COLUMN IF EXISTS requeue_count;
