-- A key reported lost or stolen is marked 'compromised' and can never be verified again.
-- The lawyer verifies with a new key and the reviewer links the old account to it.
ALTER TABLE public.lawyer_approval_requests
    DROP CONSTRAINT IF EXISTS lawyer_approval_requests_verification_status_check;

DO $$ BEGIN
    ALTER TABLE public.lawyer_approval_requests
        ADD CONSTRAINT lawyer_approval_requests_verification_status_check
            CHECK (verification_status IN ('active', 'revoked', 'compromised'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
