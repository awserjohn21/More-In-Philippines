-- 051_probono_code_reservation.sql
--
-- Adds the missing link between pro_bono_codes and the certificate-of-indigency
-- approval flow (screening_submissions). Today a generated code carries only
-- (lawyer_id, valid_month, valid_year) -- nothing ties it to a specific client or
-- request, so approving a screening_submissions row has no way to reserve a code
-- for that client. used_by_user_id is not usable for this: it is only set at
-- redemption time (booking), not at approval time.
--
-- reserved_client_id / screening_submission_id / reserved_at let an approval claim
-- one existing, unreserved, unused code row for that lawyer+month and assign it to
-- the client. uq_probono_code_submission keeps a submission from ever claiming more
-- than one code. idx_probono_codes_claimable is a partial index over exactly the rows
-- a claim query scans (unreserved AND unused), scoped to (lawyer_id, valid_month,
-- valid_year).
--
-- Idempotent: IF NOT EXISTS on the columns/index; duplicate_object guard on the
-- named UNIQUE constraint, matching 049's style for constraints that lack a native
-- IF NOT EXISTS form.

ALTER TABLE public.pro_bono_codes
    ADD COLUMN IF NOT EXISTS reserved_client_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS screening_submission_id BIGINT REFERENCES public.screening_submissions(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS reserved_at TIMESTAMPTZ;

DO $$ BEGIN
    ALTER TABLE public.pro_bono_codes
        ADD CONSTRAINT uq_probono_code_submission UNIQUE (screening_submission_id);
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_probono_codes_claimable
    ON public.pro_bono_codes (lawyer_id, valid_month, valid_year)
    WHERE reserved_client_id IS NULL AND is_used = FALSE;
