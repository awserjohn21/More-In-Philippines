-- The signed manifest behind a VD submission (lawyer verification via VD).
--
-- `manifest` is the full lawyer-signed event, kept as verifiable proof of what was submitted.
-- The wrapped key travels outside it (the event commits to it by hash), so a later leak of the
-- service key unlocks nothing.
-- The unique event id stops a replayed manifest from creating a second submission.

ALTER TABLE public.affidavit_screening_submissions
    ADD COLUMN IF NOT EXISTS manifest          jsonb,
    ADD COLUMN IF NOT EXISTS manifest_event_id text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_affidavit_submission_manifest_event
    ON public.affidavit_screening_submissions (manifest_event_id)
    WHERE manifest_event_id IS NOT NULL;
