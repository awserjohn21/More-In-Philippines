-- The signed manifest behind a VD submission (lawyer verification via VD).
--
-- `manifest` is the lawyer-signed event minus `wrapped_file_key`, kept as proof of what was
-- submitted; dropping the wrapped key means a later leak of the service key unlocks nothing.
-- The unique event id stops a replayed manifest from creating a second submission.

ALTER TABLE public.affidavit_screening_submissions
    ADD COLUMN IF NOT EXISTS manifest          jsonb,
    ADD COLUMN IF NOT EXISTS manifest_event_id text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_affidavit_submission_manifest_event
    ON public.affidavit_screening_submissions (manifest_event_id)
    WHERE manifest_event_id IS NOT NULL;
