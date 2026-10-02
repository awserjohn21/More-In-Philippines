-- Role vocabulary, STAGE B of three: flip the STORED value from 'super_admin' to 'host'.
--
-- Stage A (081) made every CHECK, and every piece of application code, accept both names while still storing
-- and minting 'super_admin'. This is the flip: the stored rows become 'host', and the release this ships with
-- mints 'host' (structs/roles.rs: HOST_ROLE). Stage C (a later release, after the 30-day refresh window has
-- drained every token minted under the old name) narrows the CHECKs to 'host' alone.
--
-- Safe to run ahead of the code that mints 'host': both names are accepted everywhere, so an image from before
-- this release still resolves a 'host' row as the Host (is_host_role) -- it just stamps new rows 'super_admin',
-- which the CHECKs still allow and which the next flip statement would rewrite. Nothing is dropped.
--
-- `audit_logs.actor_role` is deliberately NOT rewritten: it is history (what the actor was called at the time),
-- has no CHECK, and nothing reads it by value.
--
-- Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

-- 077's two-way flag/role trigger: the flag -> role direction used to return the old name. Redefined FIRST so
-- the UPDATE below, which touches `role`, cannot be undone by a trigger that maps is_super_admin back to
-- 'super_admin'. (The role -> flag direction already recognises both.)
CREATE OR REPLACE FUNCTION public.users_sync_role() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  from_flags text := CASE
                       WHEN NEW.is_super_admin THEN 'host'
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

  NEW.is_super_admin := (NEW.role IN ('super_admin', 'host'));
  NEW.is_paralegal   := (NEW.role = 'paralegal');
  NEW.is_lawyer      := (NEW.role = 'lawyer');
  RETURN NEW;
END $$;

UPDATE public.users SET role = 'host' WHERE role = 'super_admin';

UPDATE public.persona_tab_permissions SET role = 'host' WHERE role = 'super_admin';

UPDATE public.account_badges SET badge_type = 'host' WHERE badge_type = 'super_admin';

UPDATE public.support_tickets SET reporter_role = 'host' WHERE reporter_role = 'super_admin';

-- The design stores the tour role under the new name too. (api/account_tour.rs excludes the Host from tours,
-- so the old value could never cause a replay; this is only vocabulary.)
UPDATE public.users
   SET tours_completed = array_replace(tours_completed, 'super_admin', 'host')
 WHERE 'super_admin' = ANY (tours_completed);
