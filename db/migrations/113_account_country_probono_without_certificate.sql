-- A Certificate of Indigency is a Philippine barangay document, so a client outside the
-- Philippines could never request Pro Bono. An account now has a country, chosen by the user;
-- outside the Philippines a request needs no certificate, and the lawyer sees the client's country
-- and whether the client's device was in the Philippines when asking (never coordinates).
-- Additive only, for deploy-migrate.sh's expand step. Idempotent; no BEGIN/COMMIT.

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS country VARCHAR(2);

DO $$ BEGIN
    ALTER TABLE public.users
        ADD CONSTRAINT users_country_check CHECK (country ~ '^[A-Z]{2}$');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public.screening_submissions
    ALTER COLUMN certificate_key DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS client_country VARCHAR(2),
    ADD COLUMN IF NOT EXISTS location_check VARCHAR(20),
    -- Outside the Philippines the request has no certificate or declaration, only the client's
    -- reason, so it is kept for the lawyer (the older free-text note still is not).
    ADD COLUMN IF NOT EXISTS reason TEXT;

DO $$ BEGIN
    ALTER TABLE public.screening_submissions
        ADD CONSTRAINT screening_submissions_location_check_check
            CHECK (location_check IN ('in_philippines', 'outside_philippines', 'not_checked'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- The API enforces this too; here so no path can store a Philippine request without a certificate.
DO $$ BEGIN
    ALTER TABLE public.screening_submissions
        ADD CONSTRAINT screening_submissions_certificate_outside_ph_only
            CHECK (certificate_key IS NOT NULL OR (client_country IS NOT NULL AND client_country <> 'PH'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
