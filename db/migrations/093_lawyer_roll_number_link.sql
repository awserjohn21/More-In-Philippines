-- Finding a lawyer's old account on a new key: a keyed hash of the IBP roll number matches the
-- two accounts; a retired badge row keeps the old key's revocation publishable after the move.
-- Idempotent; no BEGIN/COMMIT.

ALTER TABLE public.lawyer_profiles ADD COLUMN IF NOT EXISTS roll_number_hmac TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_lawyer_profiles_roll_number_hmac
    ON public.lawyer_profiles (roll_number_hmac)
    WHERE roll_number_hmac IS NOT NULL;

ALTER TABLE public.affidavit_screening_submissions ADD COLUMN IF NOT EXISTS roll_number_hmac TEXT;

ALTER TABLE public.account_badges
    ADD COLUMN IF NOT EXISTS retired_npub TEXT,
    ADD COLUMN IF NOT EXISTS retired_reviewed_hash TEXT;

-- Re-keying updates users.npub; the badge rows follow it.
ALTER TABLE public.account_badges DROP CONSTRAINT IF EXISTS account_badges_npub_fkey;
ALTER TABLE public.account_badges
    ADD CONSTRAINT account_badges_npub_fkey FOREIGN KEY (npub) REFERENCES public.users(npub)
        ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE public.lawyer_badges DROP CONSTRAINT IF EXISTS lawyer_badges_npub_fkey;
ALTER TABLE public.lawyer_badges
    ADD CONSTRAINT lawyer_badges_npub_fkey FOREIGN KEY (npub) REFERENCES public.users(npub)
        ON DELETE CASCADE ON UPDATE CASCADE;
