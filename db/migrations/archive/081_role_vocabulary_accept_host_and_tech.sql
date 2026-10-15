-- Role vocabulary, STAGE A of three (phase 7 of the users / matters refactor): ACCEPT `host` and `tech`.
--
-- The product calls the top persona "Host"; the stored value has always been 'super_admin'. Renaming a value
-- that sits in a live JWT claim, in `users.role`, and in rows of five other tables cannot be done in one step
-- without stranding anything that only knows the old name: a rolled-back image, a token issued a minute ago, a
-- browser holding the old bundle. So it ships in three releases:
--
--   A (this file)  Every CHECK ACCEPTS BOTH 'super_admin' and 'host'. Application code accepts both too.
--                  NOTHING is rewritten: stored rows and minted tokens are still 'super_admin', so this release
--                  changes no behaviour and any image, old or new, keeps working.
--   B (later)      Flip the stored data and the minted token to 'host' (one migration, one constant in code).
--   C (later)      Drop 'super_admin' from the CHECKs and from the code.
--
-- B and C are deliberately NOT in db/migrations/: the deploy VM applies every file in that folder in one go,
-- which would collapse the three releases back into one.
--
-- `tech` is the role Tech Admin used to have (removed in 045 / AD-100). The schema and vocabulary ACCEPT it, as
-- new-db-design.md specifies ("preserved just in case"), but it is granted nothing: no tab in TAB_ELIGIBILITY, no
-- invite path in the UI, and an account holding it resolves to the least-privileged session. It stays inert
-- until someone defines what it is for.
--
-- Every constraint below is written as the FULL UNION of the values any branch needs. This family of CHECKs has
-- been broken before by one migration dropping what another had added (audit_logs.category, three times).
-- Superset-only, so every existing row still satisfies it and a replay is a no-op.
--
-- Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

-- users.role: the one role per account (077).
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public.users
    ADD CONSTRAINT users_role_check
    CHECK (role IN ('client', 'lawyer', 'paralegal', 'tech', 'super_admin', 'host'));

-- The runtime tab-permission matrix, keyed by role.
ALTER TABLE public.persona_tab_permissions DROP CONSTRAINT IF EXISTS persona_tab_permissions_role_check;
ALTER TABLE public.persona_tab_permissions
    ADD CONSTRAINT persona_tab_permissions_role_check
    CHECK (role IN ('super_admin', 'host', 'paralegal', 'tech'));

-- The anti-lockout rule: the Host's rows can never be disabled, under either name. The constraint keeps its
-- historical name; renaming it would only churn dump.sql.
ALTER TABLE public.persona_tab_permissions DROP CONSTRAINT IF EXISTS persona_tab_permissions_super_admin_always_enabled;
ALTER TABLE public.persona_tab_permissions
    ADD CONSTRAINT persona_tab_permissions_super_admin_always_enabled
    CHECK (role NOT IN ('super_admin', 'host') OR enabled);

-- Who filed a support ticket (POST /api/tickets binds it from the caller's JWT role).
ALTER TABLE public.support_tickets DROP CONSTRAINT IF EXISTS support_tickets_reporter_role_check;
ALTER TABLE public.support_tickets
    ADD CONSTRAINT support_tickets_reporter_role_check
    CHECK (reporter_role IN ('client', 'lawyer', 'paralegal', 'tech', 'super_admin', 'host'));

-- Platform badges. 'tech' deliberately has none: it holds no standing to attest.
ALTER TABLE public.account_badges DROP CONSTRAINT IF EXISTS account_badges_badge_type_check;
ALTER TABLE public.account_badges
    ADD CONSTRAINT account_badges_badge_type_check
    CHECK (badge_type IN ('lawyer', 'paralegal', 'super_admin', 'host'));

-- Invite-created staff profiles and the invites themselves: the staff personas an invite can create.
-- (The API still only offers 'paralegal'; this only stops the schema being the thing that forbids 'tech'.)
ALTER TABLE public.admin_persona_profiles DROP CONSTRAINT IF EXISTS admin_persona_profiles_role_check;
ALTER TABLE public.admin_persona_profiles
    ADD CONSTRAINT admin_persona_profiles_role_check
    CHECK (role IN ('paralegal', 'tech'));

ALTER TABLE public.user_invites DROP CONSTRAINT IF EXISTS user_invites_invited_role_check;
ALTER TABLE public.user_invites
    ADD CONSTRAINT user_invites_invited_role_check
    CHECK (invited_role IN ('paralegal', 'tech'));

-- audit_logs.actor_role has no CHECK (free text), so there is nothing to widen there; its 'super_admin' history
-- is rewritten, if at all, by stage B.

-- 077's two-way flag/role trigger, made to recognise `host` too. It derives the legacy `is_super_admin` flag from
-- `role`, and until now that meant `role = 'super_admin'` only -- so a row holding the newly accepted 'host' would
-- have been given is_super_admin = false. What the flags map BACK to (`from_flags`) is still 'super_admin': that is
-- the value stored in this stage, and stage B is what changes it.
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

  NEW.is_super_admin := (NEW.role IN ('super_admin', 'host'));
  NEW.is_paralegal   := (NEW.role = 'paralegal');
  NEW.is_lawyer      := (NEW.role = 'lawyer');
  RETURN NEW;
END $$;
