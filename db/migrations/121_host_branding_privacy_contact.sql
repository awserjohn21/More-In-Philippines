-- Host-set operator details for the public Privacy Notice, editable from the Branding tab:
-- organisation name, postal address, privacy contact name and email. NULL means not set.
-- Capped at 120 / 400 / 120 / 254 characters (the handler enforces the same limits).
-- Idempotent: safe to re-run.

ALTER TABLE public.host_branding ADD COLUMN IF NOT EXISTS privacy_org_name TEXT;
ALTER TABLE public.host_branding ADD COLUMN IF NOT EXISTS privacy_org_address TEXT;
ALTER TABLE public.host_branding ADD COLUMN IF NOT EXISTS privacy_contact_name TEXT;
ALTER TABLE public.host_branding ADD COLUMN IF NOT EXISTS privacy_contact_email TEXT;

DO $$
BEGIN
    ALTER TABLE public.host_branding
        ADD CONSTRAINT host_branding_privacy_org_name_len CHECK (
            privacy_org_name IS NULL OR char_length(privacy_org_name) BETWEEN 1 AND 120
        );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    ALTER TABLE public.host_branding
        ADD CONSTRAINT host_branding_privacy_org_address_len CHECK (
            privacy_org_address IS NULL OR char_length(privacy_org_address) BETWEEN 1 AND 400
        );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    ALTER TABLE public.host_branding
        ADD CONSTRAINT host_branding_privacy_contact_name_len CHECK (
            privacy_contact_name IS NULL OR char_length(privacy_contact_name) BETWEEN 1 AND 120
        );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    ALTER TABLE public.host_branding
        ADD CONSTRAINT host_branding_privacy_contact_email_len CHECK (
            privacy_contact_email IS NULL OR char_length(privacy_contact_email) BETWEEN 1 AND 254
        );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
