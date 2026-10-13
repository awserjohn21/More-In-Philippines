--
-- 095_probono_code_hash.sql
--
-- Pro bono codes stop being stored. A code is HMAC-derived (PROBONO_CODE_HMAC_KEY) from inputs
-- kept on the row and is recomputed for display; redemption looks up code_hash, the SHA-256 hex
-- of the normalised code (uppercase, spaces/dashes stripped, O->0, I/L->1).
--
-- code_kind: 'legacy' (pre-094 random hex, plaintext kept in `code`), 'direct' (lawyer's
-- generator: lawyer_id + code_issued_at_unix + code_nonce) or 'submission' (an approval:
-- screening_submission_id + reserved_client_id + lawyer_id + code_issued_at_unix).
--
-- `code` becomes nullable: new rows leave it NULL. Legacy plaintext is left in place so old
-- codes can still be shown to their owner; the backfill below makes them redeemable by hash.
--
-- Idempotent: IF NOT EXISTS on columns/index, and the backfill only touches rows without a hash.

ALTER TABLE public.pro_bono_codes
    ADD COLUMN IF NOT EXISTS code_hash TEXT,
    ADD COLUMN IF NOT EXISTS code_kind TEXT NOT NULL DEFAULT 'legacy',
    ADD COLUMN IF NOT EXISTS code_issued_at_unix BIGINT,
    ADD COLUMN IF NOT EXISTS code_nonce TEXT;

ALTER TABLE public.pro_bono_codes ALTER COLUMN code DROP NOT NULL;

DO $$ BEGIN
    ALTER TABLE public.pro_bono_codes
        ADD CONSTRAINT pro_bono_codes_code_kind_check
        CHECK (code_kind IN ('legacy', 'direct', 'submission'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

UPDATE public.pro_bono_codes
SET code_hash = encode(
        sha256(convert_to(
            translate(upper(regexp_replace(code, '[[:space:]-]', '', 'g')), 'OIL', '011'),
            'UTF8')),
        'hex')
WHERE code_hash IS NULL AND code IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_pro_bono_codes_code_hash
    ON public.pro_bono_codes (code_hash);
