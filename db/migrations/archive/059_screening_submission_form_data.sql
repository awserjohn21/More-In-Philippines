-- Give screening_submissions a place to hold a filled-out form alongside its document.
--
-- The new pro-bono request is a form plus one uploaded file or picture. It lands here rather
-- than in `approval` for one decisive reason: screening_processor.rs polls
-- `screening_submissions WHERE processing_state = 'queued'` and nothing else, so a row in
-- `approval` is never AI-screened -- and the failure is silent, since the classification
-- columns simply stay NULL with nothing to notice it by. Landing here also inherits
-- `client_id`, which `approval` has no column for at all, so the reviewing lawyer can finally
-- see who a pro-bono request came from.
--
-- Only `form_data` is added. The uploaded file is singular, so `certificate_key` already
-- carries it and no second document column is invented ahead of a need. There is likewise no
-- `kind` discriminator: "this submission has a form" is exactly `form_data IS NOT NULL`, and a
-- separate column could disagree with the data it describes.
--
-- JSONB, not columns: the form's fields are the other developer's to define and will change
-- while it is being built. Freezing them into DDL would put every field revision through a
-- migration and a cross-branch number claim. Anything that later needs indexing or a
-- constraint can be promoted to a real column then, which is a narrower decision than
-- guessing the shape now.
--
-- The AI worker needs no change: it reads `certificate_key`, which the new form still
-- provides, so the picture is screened exactly as a certificate is today.
--
-- Idempotent: safe to re-run on an existing auto_db.

ALTER TABLE public.screening_submissions
  ADD COLUMN IF NOT EXISTS form_data jsonb;

COMMENT ON COLUMN public.screening_submissions.form_data IS
  'Filled-out pro-bono request form. NULL for a plain certificate-of-indigency submission, '
  'which is how the reviewer tells the two apart. Shape is owned by the submission flow.';
