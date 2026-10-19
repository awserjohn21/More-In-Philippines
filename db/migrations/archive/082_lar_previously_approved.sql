-- previously_approved moves onto lawyer_approval_requests (phase 5b follow-up, EXPAND half).
--
-- new-db-design.md puts `previously_approved` on `lawyer_approval_requests`: it is a one-way latch on a
-- LAWYER's approval -- once approved even once it stays true through any later rejection, which is what
-- keeps an approved-then-rejected lawyer out of the inactive-account cleanup worker's reach. 079 left it on
-- `users` so a client promoted to lawyer would keep their old value. That is being reversed: a promoted client
-- is a fresh applicant and starts false, and the design's placement wins.
--
-- STALE DATA, cleaned here: 66 clients, 2 paralegals and a Host carry previously_approved = true although
-- they never had an approval to latch (an old backfill set it for every approved account). Left alone, the
-- sync trigger below would copy that onto a client the moment they become a lawyer, so it is reset for every
-- non-lawyer. Lawyers' values are copied across untouched.
--
-- EXPAND ONLY, like 077-081: nothing is dropped. `users.previously_approved` stays, kept in step with the new
-- column by the same two-way triggers 079 introduced (extended below), so an image that still reads or writes
-- it keeps working. The contract migration drops it from `users` together with the other old columns.
--
-- Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

ALTER TABLE public.lawyer_approval_requests
    ADD COLUMN IF NOT EXISTS previously_approved BOOLEAN NOT NULL DEFAULT false;

-- Backfill BEFORE the triggers are extended, so the trigger is not what does the work.
UPDATE public.lawyer_approval_requests lar
   SET previously_approved = u.previously_approved
  FROM public.users u
 WHERE u.id = lar.user_id
   AND u.previously_approved
   AND NOT lar.previously_approved;

-- Only lawyers have an approval to latch. Runs before the extended trigger exists, and `previously_approved`
-- is not in the old trigger's column list, so it fires nothing.
UPDATE public.users
   SET previously_approved = false
 WHERE role <> 'lawyer'
   AND previously_approved;

-- ---------------------------------------------------------------------------
-- users -> lawyer tables: now mirrors previously_approved too. (Same function as 078/079, one column added.)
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
         (user_id, approval_status, rejection_feedback, reviewed_at, live_check_photo,
          previously_approved)
  VALUES (NEW.id, NEW.approval_status, NEW.rejection_feedback, NEW.reviewed_at, NEW.live_check_photo,
          NEW.previously_approved)
  ON CONFLICT (user_id) DO UPDATE
     SET approval_status     = EXCLUDED.approval_status,
         rejection_feedback  = EXCLUDED.rejection_feedback,
         reviewed_at         = EXCLUDED.reviewed_at,
         live_check_photo    = EXCLUDED.live_check_photo,
         previously_approved = EXCLUDED.previously_approved,
         updated_at          = now()
   WHERE (lawyer_approval_requests.approval_status, lawyer_approval_requests.rejection_feedback,
          lawyer_approval_requests.reviewed_at, lawyer_approval_requests.live_check_photo,
          lawyer_approval_requests.previously_approved)
         IS DISTINCT FROM
         (EXCLUDED.approval_status, EXCLUDED.rejection_feedback, EXCLUDED.reviewed_at,
          EXCLUDED.live_check_photo, EXCLUDED.previously_approved);

  RETURN NULL;
END $$;

-- A trigger's column list cannot be altered in place; previously_approved joins the others.
DROP TRIGGER IF EXISTS trg_users_sync_lawyer_tables ON public.users;
CREATE TRIGGER trg_users_sync_lawyer_tables
    AFTER INSERT OR UPDATE OF role, is_lawyer, consultation_fee_sats, probono_annual_limit,
                              onchain_address, btcpay_url, btcpay_store_id, btcpay_api_key_enc,
                              nwc_connection_enc, bolt12_offer,
                              approval_status, rejection_feedback, reviewed_at, live_check_photo,
                              previously_approved
    ON public.users
    FOR EACH ROW WHEN (pg_trigger_depth() = 0)
    EXECUTE FUNCTION public.users_sync_lawyer_tables();

-- ---------------------------------------------------------------------------
-- lawyer tables -> users: so a rolled-back image reads the current latch.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lawyer_approval_requests_sync_users() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.users
     SET approval_status     = NEW.approval_status,
         rejection_feedback  = NEW.rejection_feedback,
         reviewed_at         = NEW.reviewed_at,
         live_check_photo    = NEW.live_check_photo,
         previously_approved = NEW.previously_approved
   WHERE id = NEW.user_id
     AND (approval_status, rejection_feedback, reviewed_at, live_check_photo, previously_approved)
         IS DISTINCT FROM
         (NEW.approval_status, NEW.rejection_feedback, NEW.reviewed_at, NEW.live_check_photo,
          NEW.previously_approved);
  RETURN NULL;
END $$;
