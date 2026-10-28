-- The lawyer's location (a geohash) and the year they were admitted to the bar, kept on the
-- lawyer's profile row so GET /db_api/lawyers can return them for the lawyer cards: the app sorts
-- "nearest" by the geohash and shows years of practice. The backend does not read Nostr relays, and
-- neither value can be derived. Both are also in the lawyer's Nostr profile; the profile page saves
-- both. Lawyers who have not saved yet read as NULL. Idempotent; no BEGIN/COMMIT.

ALTER TABLE public.lawyer_profiles
    ADD COLUMN IF NOT EXISTS geohash TEXT,
    ADD COLUMN IF NOT EXISTS practicing_since SMALLINT;

DO $$ BEGIN
    ALTER TABLE public.lawyer_profiles
        ADD CONSTRAINT lawyer_profiles_geohash_format
            CHECK (geohash IS NULL OR geohash ~ '^[0-9b-hjkmnp-z]{1,12}$');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
    ALTER TABLE public.lawyer_profiles
        ADD CONSTRAINT lawyer_profiles_practicing_since_range
            CHECK (practicing_since IS NULL OR practicing_since BETWEEN 1900 AND 2100);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
