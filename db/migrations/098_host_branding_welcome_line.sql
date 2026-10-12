-- Host-set welcome line shown under the instance name on the landing page, editable from the
-- Branding tab. Replaces the fixed tagline; NULL means nothing is shown. Capped at 160
-- characters (the handler enforces the same limit). Idempotent: safe to re-run.

ALTER TABLE public.host_branding ADD COLUMN IF NOT EXISTS welcome_line TEXT;

DO $$
BEGIN
    ALTER TABLE public.host_branding
        ADD CONSTRAINT host_branding_welcome_line_len CHECK (
            welcome_line IS NULL OR char_length(welcome_line) BETWEEN 1 AND 160
        );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
