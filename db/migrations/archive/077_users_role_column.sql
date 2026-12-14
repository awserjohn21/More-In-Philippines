-- users.role (phase 4 of the users / matters refactor, EXPAND half).
--
-- is_lawyer / is_paralegal / is_super_admin are one single-choice attribute modelled as three
-- independent booleans, which is how an account ends up in a state the product has no name for
-- (a paralegal who also applied as a lawyer, and then cannot log in as staff). One column makes
-- that unrepresentable.
--
-- Vocabulary stays the CURRENT wire vocabulary: 'super_admin', not 'host'. Renaming it is a later
-- phase, because it is a live JWT claim value. No other role CHECK in the schema moves here.
--
-- EXPAND ONLY: nothing is dropped. deploy-migrate.sh requires additive migrations so that rolling
-- an image back still runs against this schema, so the three booleans stay, kept in step with
-- `role` by a trigger in BOTH directions:
--   * an older image that still writes the flags gets `role` derived from them;
--   * new code that writes `role` gets the flags derived from it.
-- The contract migration (078) drops the trigger and the booleans once no rollbackable image
-- reads them.
--
-- Precedence when more than one flag is set: super_admin > paralegal > lawyer > client. That is
-- exactly unified_auth.rs::resolve_role, so every account keeps the role it already logged in as.
-- Rows holding two flags are collapsed (and the secondary flag cleared); a NOTICE says how many.
--
-- Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS role VARCHAR(20) NOT NULL DEFAULT 'client';

-- Backfill BEFORE the trigger exists, so it is not what does the work. Only rows still at the
-- default are touched, which is what makes a replay a no-op.
DO $$
DECLARE
  multi integer;
BEGIN
  SELECT count(*) INTO multi
    FROM public.users
   WHERE (is_super_admin::int + is_paralegal::int + is_lawyer::int) > 1;
  IF multi > 0 THEN
    RAISE NOTICE '% account(s) held more than one role flag; collapsed by precedence super_admin > paralegal > lawyer', multi;
  END IF;
END $$;

UPDATE public.users
   SET role = CASE
                WHEN is_super_admin THEN 'super_admin'
                WHEN is_paralegal   THEN 'paralegal'
                WHEN is_lawyer      THEN 'lawyer'
                ELSE 'client'
              END
 WHERE role = 'client'
   AND (is_super_admin OR is_paralegal OR is_lawyer);

-- Make the flags agree with the role they collapsed into, so the two never disagree on disk.
UPDATE public.users
   SET is_super_admin = (role = 'super_admin'),
       is_paralegal   = (role = 'paralegal'),
       is_lawyer      = (role = 'lawyer')
 WHERE is_super_admin IS DISTINCT FROM (role = 'super_admin')
    OR is_paralegal   IS DISTINCT FROM (role = 'paralegal')
    OR is_lawyer      IS DISTINCT FROM (role = 'lawyer');

DO $$ BEGIN
  ALTER TABLE public.users
    ADD CONSTRAINT users_role_check
    CHECK (role IN ('client', 'lawyer', 'paralegal', 'super_admin'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Two-way sync for the transition window.
--   INSERT  role still at its 'client' default while a flag is set  -> an older image wrote only
--           flags: take the role from them. Otherwise role is authoritative.
--   UPDATE  role changed -> role wins. Only flags changed -> take the role from them.
-- In every case the flags are then rewritten from the final role, so they can never encode more
-- than one persona. An older image doing `is_lawyer = is_lawyer OR ...` on a paralegal therefore
-- leaves them a paralegal (precedence), rather than minting a two-role account.
CREATE OR REPLACE FUNCTION public.users_sync_role() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  from_flags text := CASE
                       WHEN NEW.is_super_admin THEN 'super_admin'
                       WHEN NEW.is_paralegal   THEN 'paralegal'
                       WHEN NEW.is_lawyer      THEN 'lawyer'
                       ELSE 'client'
                     END;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.role = 'client' AND from_flags <> 'client' THEN
      NEW.role := from_flags;
    END IF;
  ELSIF NEW.role IS NOT DISTINCT FROM OLD.role
        AND (NEW.is_super_admin, NEW.is_paralegal, NEW.is_lawyer)
            IS DISTINCT FROM (OLD.is_super_admin, OLD.is_paralegal, OLD.is_lawyer) THEN
    NEW.role := from_flags;
  END IF;

  NEW.is_super_admin := (NEW.role = 'super_admin');
  NEW.is_paralegal   := (NEW.role = 'paralegal');
  NEW.is_lawyer      := (NEW.role = 'lawyer');
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_users_sync_role ON public.users;
CREATE TRIGGER trg_users_sync_role
    BEFORE INSERT OR UPDATE ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.users_sync_role();
