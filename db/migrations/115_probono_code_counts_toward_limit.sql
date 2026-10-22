-- The lawyer's yearly Pro Bono limit (default 60) stands for the Supreme Court's Philippine Pro Bono
-- requirement. A client outside the Philippines can still be given a code, but it must not count
-- toward that limit, so a code now says whether it counts. Every existing code does.
-- Additive only, for deploy-migrate.sh's expand step. Idempotent; no BEGIN/COMMIT.
ALTER TABLE public.pro_bono_codes
    ADD COLUMN IF NOT EXISTS counts_toward_limit BOOLEAN NOT NULL DEFAULT TRUE;
