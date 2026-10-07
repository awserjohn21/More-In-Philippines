-- Soft-delete the pro bono form at the decision, and track the signed declaration as a column.
--
-- form_soft_deleted_at: stamped when the lawyer decides. The retention sweep hard-deletes
-- `form_data` a fixed time later, so until then the form is recoverable (clear the column) and
-- the lawyer can still download it. The clock is this column, not `updated_at`, which any later
-- write to the row would reset.
--
-- signed_declaration_key: the signed, printed declaration's key used to live only inside
-- `form_data`. Document access only presigns a key some table tracks, so the lawyer could not
-- open it, and clearing the form would have orphaned the object. A column survives the sweep.

ALTER TABLE public.screening_submissions
    ADD COLUMN IF NOT EXISTS form_soft_deleted_at timestamptz,
    ADD COLUMN IF NOT EXISTS signed_declaration_key text;

-- Rows decided before this migration get a fresh window from now, not from their decision, so
-- the first sweep cannot delete old forms at once.
UPDATE public.screening_submissions
   SET form_soft_deleted_at = now()
 WHERE status <> 'pending'
   AND form_data IS NOT NULL
   AND form_soft_deleted_at IS NULL;

-- `form_data` is client-written and this column is later presigned for the reviewing lawyer, so
-- only a key under the same client's own upload prefix is promoted.
UPDATE public.screening_submissions
   SET signed_declaration_key = form_data ->> 'signed_declaration_key'
 WHERE signed_declaration_key IS NULL
   AND form_data ->> 'signed_declaration_key' ~ '^pro-bono-uploads/[0-9]+/[A-Za-z0-9._-]+$'
   AND form_data ->> 'signed_declaration_key' LIKE 'pro-bono-uploads/' || client_id || '/%'
   AND form_data ->> 'signed_declaration_key' NOT LIKE '%..%';

CREATE INDEX IF NOT EXISTS idx_screening_submissions_signed_declaration_key
    ON public.screening_submissions (signed_declaration_key)
    WHERE signed_declaration_key IS NOT NULL;
