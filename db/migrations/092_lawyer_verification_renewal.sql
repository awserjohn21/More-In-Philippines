-- Lawyer verification renewal: a lawyer's approval lasts 30 days from the last signed-challenge
-- login (last_renewed_at). verification_status is the revocation switch (used by a later step).
-- Idempotent; no BEGIN/COMMIT.

ALTER TABLE public.lawyer_approval_requests
    ADD COLUMN IF NOT EXISTS verification_status VARCHAR(20) NOT NULL DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS last_renewed_at TIMESTAMPTZ;

DO $$ BEGIN
    ALTER TABLE public.lawyer_approval_requests
        ADD CONSTRAINT lawyer_approval_requests_verification_status_check
            CHECK (verification_status IN ('active', 'revoked'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Starts every approved lawyer's window today, so the deploy logs nobody out.
UPDATE public.lawyer_approval_requests
   SET last_renewed_at = now()
 WHERE approval_status = 'approved' AND last_renewed_at IS NULL;

-- A fresh approval starts a fresh window. BEFORE trigger on this table only: the 078/079 sync
-- triggers write approval_status through, and this one just stamps the row they are writing.
CREATE OR REPLACE FUNCTION public.lawyer_approval_requests_stamp_renewal() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.approval_status = 'approved'
     AND (TG_OP = 'INSERT' OR OLD.approval_status IS DISTINCT FROM 'approved') THEN
    NEW.last_renewed_at := now();
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_lawyer_approval_requests_stamp_renewal ON public.lawyer_approval_requests;
CREATE TRIGGER trg_lawyer_approval_requests_stamp_renewal
    BEFORE INSERT OR UPDATE OF approval_status ON public.lawyer_approval_requests
    FOR EACH ROW
    EXECUTE FUNCTION public.lawyer_approval_requests_stamp_renewal();
