-- Guided tour for new accounts. 072 claimed per Change-Code-docs.md.
--
-- An array, not a boolean: `promote_user` turns a client into a lawyer on the same row, and a
-- single flag would mean a promoted client never sees the lawyer tour.
--
-- The backfill is what stops existing users being shown it: everyone who exists now is marked
-- as having seen everything, so only rows inserted after this migration start empty.
--
-- Run against the live database before rebuilding the Rust backend.

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS tours_completed text[] NOT NULL DEFAULT '{}';

UPDATE public.users
   SET tours_completed = ARRAY['client', 'lawyer', 'paralegal', 'super_admin'];
