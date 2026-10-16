-- Lawyer subtype tables, part 1 of 2 (phase 5a of the users / matters refactor, EXPAND half).
--
-- Eight of the 13 lawyer-only columns on `users` move here, leaving `users` as identity:
--   lawyer_profiles          consultation_fee_sats, probono_annual_limit
--   lawyer_payment_methods   onchain_address, btcpay_url, btcpay_store_id, btcpay_api_key_enc,
--                            nwc_connection_enc, bolt12_offer
-- (`lightning_contact` stays on users: clients use it too, for refunds.) The five approval columns
-- move in 079.
--
-- Today every account -- clients, paralegals, the Host -- carries a fee of 1000 and a pro bono limit
-- of 60 it will never use. Only role = 'lawyer' accounts get a row here.
--
-- EXPAND ONLY: nothing is dropped. deploy-migrate.sh requires additive migrations so that rolling an
-- image back still runs against this schema, so the old `users` columns stay and are kept in step
-- with the new tables by triggers in BOTH directions:
--   * an older image that writes the old columns has the write mirrored into the new tables;
--   * new code that writes the new tables has it mirrored back to the old columns.
-- Each trigger is guarded with pg_trigger_depth() = 0, so a mirrored write does not mirror itself
-- back. The contract migration drops the triggers and the old columns together.
--
-- `lawyer_payment_methods` is lazy: a row exists only once a lawyer has configured something, so a
-- lawyer who never set up a wallet has no row there. Readers LEFT JOIN it.
--
-- The nine tables that carry a lawyer_id are re-pointed from users(id) at lawyer_profiles(user_id),
-- so "this id is a lawyer" is enforced by the schema instead of by convention. Each keeps its current
-- ON DELETE action, read from the catalog rather than assumed (matters is RESTRICT, the rest CASCADE).
--
-- Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lawyer_profiles (
    user_id               INTEGER     PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    consultation_fee_sats INTEGER     DEFAULT 1000,
    probono_annual_limit  INTEGER     NOT NULL DEFAULT 60
                          CONSTRAINT lawyer_profiles_probono_annual_limit_check
                          CHECK (probono_annual_limit > 0),
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.lawyer_payment_methods (
    user_id            INTEGER     PRIMARY KEY REFERENCES public.lawyer_profiles(user_id) ON DELETE CASCADE,
    onchain_address    TEXT,
    btcpay_url         TEXT,
    btcpay_store_id    TEXT,
    btcpay_api_key_enc BYTEA,
    nwc_connection_enc BYTEA,
    bolt12_offer       TEXT,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Backfill, BEFORE the triggers exist so it is not what does the work. ON CONFLICT DO NOTHING
-- makes a replay a no-op.
-- ---------------------------------------------------------------------------
INSERT INTO public.lawyer_profiles (user_id, consultation_fee_sats, probono_annual_limit)
SELECT id, consultation_fee_sats, probono_annual_limit
  FROM public.users
 WHERE role = 'lawyer'
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.lawyer_payment_methods
       (user_id, onchain_address, btcpay_url, btcpay_store_id, btcpay_api_key_enc,
        nwc_connection_enc, bolt12_offer)
SELECT id, onchain_address, btcpay_url, btcpay_store_id, btcpay_api_key_enc,
       nwc_connection_enc, bolt12_offer
  FROM public.users
 WHERE role = 'lawyer'
   AND (onchain_address IS NOT NULL OR btcpay_url IS NOT NULL OR btcpay_store_id IS NOT NULL
        OR btcpay_api_key_enc IS NOT NULL OR nwc_connection_enc IS NOT NULL
        OR bolt12_offer IS NOT NULL)
ON CONFLICT (user_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- users -> new tables: covers an older image that still writes the old columns.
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

  RETURN NULL;
END $$;

-- `role` and `is_lawyer` are in the column list so an account that becomes a lawyer (an older image
-- sets the flag; the 077 trigger turns it into the role) gets its rows without touching a fee column.
DROP TRIGGER IF EXISTS trg_users_sync_lawyer_tables ON public.users;
CREATE TRIGGER trg_users_sync_lawyer_tables
    AFTER INSERT OR UPDATE OF role, is_lawyer, consultation_fee_sats, probono_annual_limit,
                              onchain_address, btcpay_url, btcpay_store_id, btcpay_api_key_enc,
                              nwc_connection_enc, bolt12_offer
    ON public.users
    FOR EACH ROW WHEN (pg_trigger_depth() = 0)
    EXECUTE FUNCTION public.users_sync_lawyer_tables();

-- ---------------------------------------------------------------------------
-- new tables -> users: covers new code, so a rolled-back image reads current values.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lawyer_profiles_sync_users() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.users
     SET consultation_fee_sats = NEW.consultation_fee_sats,
         probono_annual_limit  = NEW.probono_annual_limit
   WHERE id = NEW.user_id
     AND (consultation_fee_sats, probono_annual_limit)
         IS DISTINCT FROM (NEW.consultation_fee_sats, NEW.probono_annual_limit);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_lawyer_profiles_sync_users ON public.lawyer_profiles;
CREATE TRIGGER trg_lawyer_profiles_sync_users
    AFTER INSERT OR UPDATE ON public.lawyer_profiles
    FOR EACH ROW WHEN (pg_trigger_depth() = 0)
    EXECUTE FUNCTION public.lawyer_profiles_sync_users();

CREATE OR REPLACE FUNCTION public.lawyer_payment_methods_sync_users() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.users
     SET onchain_address    = NEW.onchain_address,
         btcpay_url         = NEW.btcpay_url,
         btcpay_store_id    = NEW.btcpay_store_id,
         btcpay_api_key_enc = NEW.btcpay_api_key_enc,
         nwc_connection_enc = NEW.nwc_connection_enc,
         bolt12_offer       = NEW.bolt12_offer
   WHERE id = NEW.user_id
     AND (onchain_address, btcpay_url, btcpay_store_id, btcpay_api_key_enc,
          nwc_connection_enc, bolt12_offer)
         IS DISTINCT FROM
         (NEW.onchain_address, NEW.btcpay_url, NEW.btcpay_store_id, NEW.btcpay_api_key_enc,
          NEW.nwc_connection_enc, NEW.bolt12_offer);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_lawyer_payment_methods_sync_users ON public.lawyer_payment_methods;
CREATE TRIGGER trg_lawyer_payment_methods_sync_users
    AFTER INSERT OR UPDATE ON public.lawyer_payment_methods
    FOR EACH ROW WHEN (pg_trigger_depth() = 0)
    EXECUTE FUNCTION public.lawyer_payment_methods_sync_users();

-- ---------------------------------------------------------------------------
-- Re-point the lawyer_id foreign keys at lawyer_profiles(user_id).
--
-- Add the new constraint NOT VALID, drop the old one, then try to VALIDATE. A row whose lawyer_id is
-- not a lawyer (a CI fixture, say) leaves the constraint NOT VALID with a NOTICE rather than failing
-- the whole migration: it still guards every new write, and 073 did the same.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t       text;
  c       record;
  act     text;
  newname text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'matters', 'screening_submissions', 'affidavit_screening_submissions', 'probono_requests',
    'lawyer_practice_areas', 'invoices', 'btcpay_onchain_payments', 'pro_bono_codes',
    'pro_bono_monthly_usage'
  ] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      CONTINUE;
    END IF;
    FOR c IN
      SELECT conname, confdeltype
        FROM pg_constraint
       WHERE contype = 'f'
         AND conrelid = ('public.' || t)::regclass
         AND confrelid = 'public.users'::regclass
         AND conkey = ARRAY[(SELECT attnum FROM pg_attribute
                              WHERE attrelid = ('public.' || t)::regclass AND attname = 'lawyer_id')]
    LOOP
      act := CASE c.confdeltype
               WHEN 'c' THEN 'CASCADE'
               WHEN 'r' THEN 'RESTRICT'
               WHEN 'n' THEN 'SET NULL'
               ELSE 'NO ACTION'
             END;
      newname := t || '_lawyer_profile_fkey';
      IF NOT EXISTS (SELECT 1 FROM pg_constraint
                      WHERE conname = newname AND conrelid = ('public.' || t)::regclass) THEN
        EXECUTE format(
          'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (lawyer_id) '
          'REFERENCES public.lawyer_profiles(user_id) ON DELETE %s NOT VALID', t, newname, act);
      END IF;
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', t, c.conname);
      BEGIN
        EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', t, newname);
      EXCEPTION WHEN foreign_key_violation THEN
        RAISE NOTICE '%.lawyer_id has rows that are not lawyers; % left NOT VALID', t, newname;
      END;
    END LOOP;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 076's booking trigger skipped bookings whose lawyer is missing from `users`, to stop the matters
-- foreign key failing the booking itself. matters.lawyer_id now points at lawyer_profiles, so that is
-- the existence the check has to make; the client is still a plain users row.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.attach_booking_to_matter() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  found_matter BIGINT;
BEGIN
  IF NEW.status = 'booked' AND NEW.client_id IS NOT NULL AND NEW.matter_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.users WHERE id = NEW.client_id)
       AND EXISTS (SELECT 1 FROM public.lawyer_profiles WHERE user_id = NEW.lawyer_id) THEN
      PERFORM pg_advisory_xact_lock(
        hashtextextended('matters:' || NEW.lawyer_id::text || ':' || NEW.client_id::text, 0));

      SELECT m.id INTO found_matter
        FROM public.matters m
       WHERE m.lawyer_id = NEW.lawyer_id AND m.client_id = NEW.client_id AND m.status = 'open'
       ORDER BY m.id DESC LIMIT 1;

      IF found_matter IS NULL THEN
        INSERT INTO public.matters (client_id, lawyer_id, title)
        VALUES (NEW.client_id::integer, NEW.lawyer_id::integer, 'Consultation matter')
        RETURNING id INTO found_matter;
      END IF;

      NEW.matter_id := found_matter;
    END IF;
  END IF;
  RETURN NEW;
END $$;
