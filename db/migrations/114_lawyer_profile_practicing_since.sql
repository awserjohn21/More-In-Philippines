-- The year a lawyer was admitted to the bar, kept on the lawyer's profile row so
-- GET /db_api/lawyers can return years of practice for the lawyer cards. Nothing else stores it
-- and it cannot be derived. The lawyer's Nostr profile also carries it; the profile page saves
-- both. Lawyers who have not saved yet read as NULL. Idempotent; no BEGIN/COMMIT.

ALTER TABLE public.lawyer_profiles
    ADD COLUMN IF NOT EXISTS practicing_since SMALLINT;

DO $$ BEGIN
    ALTER TABLE public.lawyer_profiles
        ADD CONSTRAINT lawyer_profiles_practicing_since_range
            CHECK (practicing_since IS NULL OR practicing_since BETWEEN 1900 AND 2100);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
