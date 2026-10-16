-- Lawyer subtype tables, part 2 of 2 (phase 5b of the users / matters refactor, EXPAND half).
--
-- The lawyer-approval state moves off `users` into `lawyer_approval_requests`:
--   approval_status, rejection_feedback, reviewed_at, live_check_photo
-- `previously_approved` deliberately STAYS on `users`. It is an account-lifecycle flag the inactive-
-- lawyer cleanup worker reads, and 66 existing clients already carry it as true, so a client promoted to
-- lawyer later keeps being exempt from that cleanup -- exactly today's behaviour. Moving it would have
-- silently reset it for every future promotion. (`approve_lawyer` still sets it, on `users`.)
--
-- Why this exists: `approval_status` was one column shared by every persona, but only lawyers have an
-- approval workflow. Clients and the Host sit at the default 'approved' forever, and the paralegal login
-- gate that consulted it was reachable only through the multi-persona state that 077 made unrepresentable.
-- Approval is now lawyer-only, and the schema says so: a row exists only for a role = 'lawyer' account.
--
-- One current request per lawyer: UNIQUE (user_id), a deliberate deviation from new-db-design.md's
-- surrogate-key history table. Per-attempt history already lives in affidavit_screening_submissions
-- (MAX_AFFIDAVIT_ATTEMPTS = 3, enforced under an advisory lock), and every reader treats approval as a
-- single current state.
--
-- READERS MUST FAIL CLOSED. Anyone who is not a lawyer has no row here and reads as 'approved'; a LAWYER
-- with no row must read as 'pending', never 'approved'. A bare COALESCE(.., 'approved') would let a lawyer
-- whose row went missing through every approval gate, so the default depends on role.
--
-- EXPAND ONLY: nothing is dropped. deploy-migrate.sh requires additive migrations so that rolling an image
-- back still runs against this schema, so the old `users` columns stay, kept in step with the new table by
-- triggers in BOTH directions (an older image's write is mirrored in, new code's write is mirrored back),
-- each guarded with pg_trigger_depth() = 0 so a mirrored write does not mirror itself. The contract
-- migration drops the triggers and the old columns together.
--
-- Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

CREATE TABLE IF NOT EXISTS public.lawyer_approval_requests (
    id                 BIGSERIAL    PRIMARY KEY,
    user_id            INTEGER      NOT NULL UNIQUE
                                    REFERENCES public.lawyer_profiles(user_id) ON DELETE CASCADE,
    approval_status    VARCHAR(20)  NOT NULL DEFAULT 'pending'
                                    CONSTRAINT lawyer_approval_requests_status_check
                                    CHECK (approval_status IN ('pending', 'approved', 'rejected')),
    rejection_feedback TEXT,
    reviewed_at        TIMESTAMPTZ,
    live_check_photo   TEXT,
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- The cleanup worker and the Super Admin queue both filter on status.
CREATE INDEX IF NOT EXISTS idx_lawyer_approval_requests_status
    ON public.lawyer_approval_requests (approval_status);

-- Backfill, BEFORE the triggers exist so it is not what does the work. A lawyer without a profile row
-- (078 gives every lawyer one) would fail the foreign key, so make sure of it first.
INSERT INTO public.lawyer_profiles (user_id, consultation_fee_sats, probono_annual_limit)
SELECT id, consultation_fee_sats, probono_annual_limit
  FROM public.users
 WHERE role = 'lawyer'
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.lawyer_approval_requests
       (user_id, approval_status, rejection_feedback, reviewed_at, live_check_photo)
SELECT id, approval_status, rejection_feedback, reviewed_at, live_check_photo
  FROM public.users
 WHERE role = 'lawyer'
ON CONFLICT (user_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- users -> new tables. 078's function is extended in place rather than adding a second trigger:
-- AFTER triggers fire in name order, and a separate approval trigger would sort before the one that
-- creates the profile row its foreign key needs. One function keeps the order explicit.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.users_sync_lawyer_tables() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.role <> 'lawyer' THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.lawyer_profiles (user_id, consultation_fee_sats, probono_annual_limit)
  VALUES (NEW.id, NEW.consultation_fee_sats, NEW.probono_annual_limit)
  ON CONFLICT (user_id) DO UPDATE
     SET consultation_fee_sats = EXCLUDED.consultation_fee_sats,
         probono_annual_limit  = EXCLUDED.probono_annual_limit,
         updated_at            = now()
   WHERE (lawyer_profiles.consultation_fee_sats, lawyer_profiles.probono_annual_limit)
         IS DISTINCT FROM (EXCLUDED.consultation_fee_sats, EXCLUDED.probono_annual_limit);

  -- Lazy: only create the payment row once there is something to put in it.
  IF EXISTS (SELECT 1 FROM public.lawyer_payment_methods WHERE user_id = NEW.id)
     OR NEW.onchain_address IS NOT NULL OR NEW.btcpay_url IS NOT NULL
     OR NEW.btcpay_store_id IS NOT NULL OR NEW.btcpay_api_key_enc IS NOT NULL
     OR NEW.nwc_connection_enc IS NOT NULL OR NEW.bolt12_offer IS NOT NULL THEN
    INSERT INTO public.lawyer_payment_methods
           (user_id, onchain_address, btcpay_url, btcpay_store_id, btcpay_api_key_enc,
            nwc_connection_enc, bolt12_offer)
    VALUES (NEW.id, NEW.onchain_address, NEW.btcpay_url, NEW.btcpay_store_id,
            NEW.btcpay_api_key_enc, NEW.nwc_connection_enc, NEW.bolt12_offer)
    ON CONFLICT (user_id) DO UPDATE
       SET onchain_address    = EXCLUDED.onchain_address,
           btcpay_url         = EXCLUDED.btcpay_url,
           btcpay_store_id    = EXCLUDED.btcpay_store_id,
           btcpay_api_key_enc = EXCLUDED.btcpay_api_key_enc,
           nwc_connection_enc = EXCLUDED.nwc_connection_enc,
           bolt12_offer       = EXCLUDED.bolt12_offer,
           updated_at         = now()
     WHERE (lawyer_payment_methods.onchain_address, lawyer_payment_methods.btcpay_url,
            lawyer_payment_methods.btcpay_store_id, lawyer_payment_methods.btcpay_api_key_enc,
            lawyer_payment_methods.nwc_connection_enc, lawyer_payment_methods.bolt12_offer)
           IS DISTINCT FROM
           (EXCLUDED.onchain_address, EXCLUDED.btcpay_url, EXCLUDED.btcpay_store_id,
            EXCLUDED.btcpay_api_key_enc, EXCLUDED.nwc_connection_enc, EXCLUDED.bolt12_offer);
  END IF;

  INSERT INTO public.lawyer_approval_requests
         (user_id, approval_status, rejection_feedback, reviewed_at, live_check_photo)
  VALUES (NEW.id, NEW.approval_status, NEW.rejection_feedback, NEW.reviewed_at, NEW.live_check_photo)
  ON CONFLICT (user_id) DO UPDATE
     SET approval_status    = EXCLUDED.approval_status,
         rejection_feedback = EXCLUDED.rejection_feedback,
         reviewed_at        = EXCLUDED.reviewed_at,
         live_check_photo   = EXCLUDED.live_check_photo,
         updated_at         = now()
   WHERE (lawyer_approval_requests.approval_status, lawyer_approval_requests.rejection_feedback,
          lawyer_approval_requests.reviewed_at, lawyer_approval_requests.live_check_photo)
         IS DISTINCT FROM
         (EXCLUDED.approval_status, EXCLUDED.rejection_feedback, EXCLUDED.reviewed_at,
          EXCLUDED.live_check_photo);

  RETURN NULL;
END $$;

-- The column list gains the four approval columns; a trigger's list cannot be altered in place.
DROP TRIGGER IF EXISTS trg_users_sync_lawyer_tables ON public.users;
CREATE TRIGGER trg_users_sync_lawyer_tables
    AFTER INSERT OR UPDATE OF role, is_lawyer, consultation_fee_sats, probono_annual_limit,
                              onchain_address, btcpay_url, btcpay_store_id, btcpay_api_key_enc,
                              nwc_connection_enc, bolt12_offer,
                              approval_status, rejection_feedback, reviewed_at, live_check_photo
    ON public.users
    FOR EACH ROW WHEN (pg_trigger_depth() = 0)
    EXECUTE FUNCTION public.users_sync_lawyer_tables();

-- ---------------------------------------------------------------------------
-- new table -> users: so a rolled-back image reads the current approval state.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lawyer_approval_requests_sync_users() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.users
     SET approval_status    = NEW.approval_status,
         rejection_feedback = NEW.rejection_feedback,
         reviewed_at        = NEW.reviewed_at,
         live_check_photo   = NEW.live_check_photo
   WHERE id = NEW.user_id
     AND (approval_status, rejection_feedback, reviewed_at, live_check_photo)
         IS DISTINCT FROM
         (NEW.approval_status, NEW.rejection_feedback, NEW.reviewed_at, NEW.live_check_photo);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_lawyer_approval_requests_sync_users ON public.lawyer_approval_requests;
CREATE TRIGGER trg_lawyer_approval_requests_sync_users
    AFTER INSERT OR UPDATE ON public.lawyer_approval_requests
    FOR EACH ROW WHEN (pg_trigger_depth() = 0)
    EXECUTE FUNCTION public.lawyer_approval_requests_sync_users();

-- ---------------------------------------------------------------------------
-- The ONE definition of "what is this account's approval state", so readers cannot get the fail-closed
-- rule wrong one at a time. Exactly one row per user: a lawyer reads their request, or 'pending' if the
-- row is somehow missing; everyone else reads 'approved' (they have no approval workflow).
-- Join this, do not COALESCE by hand.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.account_approval AS
SELECT u.id AS user_id,
       COALESCE(lar.approval_status,
                CASE WHEN u.role = 'lawyer' THEN 'pending' ELSE 'approved' END)::varchar(20)
           AS approval_status,
       lar.rejection_feedback,
       lar.reviewed_at
  FROM public.users u
  LEFT JOIN public.lawyer_approval_requests lar ON lar.user_id = u.id;
