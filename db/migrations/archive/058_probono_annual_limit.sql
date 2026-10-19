-- 058_probono_annual_limit.sql
--
-- Lawyers previously had no way to raise the (unenforced) pro-bono code
-- generation rate above the frontend's one-per-month UX nudge. Adds a
-- per-lawyer configurable annual cap, default 60 (matching the Philippine
-- 60-cases/year pro-bono expectation), enforced against `pro_bono_codes`
-- rows per `valid_year` in the paywall-server handler.
-- Idempotent: safe to re-run.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS probono_annual_limit INTEGER NOT NULL DEFAULT 60;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'users_probono_annual_limit_check'
    ) THEN
        ALTER TABLE public.users
          ADD CONSTRAINT users_probono_annual_limit_check CHECK (probono_annual_limit > 0);
    END IF;
END $$;
