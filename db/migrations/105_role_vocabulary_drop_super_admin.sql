-- Role vocabulary, STAGE C of three: `super_admin` stops being a role.
--
-- Stage A (081) made every CHECK accept both names; stage B (100) rewrote the stored data to 'host' and made the
-- backend mint 'host'. This narrows the CHECKs so the old name cannot be stored again, and the release it ships
-- with removes `super_admin` from the code (structs/roles.rs: is_host_role is `role == "host"`).
--
-- Ship it only after stage B's release is live: until then a rolled-back image can still stamp rows 'super_admin',
-- and a token minted under the old name only stops working once the code stops accepting it.
--
-- WHO THIS LOGS OUT. A session whose token still says `super_admin` is no longer a session: its refresh is
-- answered 401 and the browser shows the login page, where one challenge-response mints a `host` token. That is
-- every Host session that was not refreshed since stage B (at most the 30-day refresh window). Nothing is lost
-- server-side; the Host's rows, matrix settings and badge were already moved to 'host' by 100.
--
-- STRAGGLERS. Anything an older image wrote as 'super_admin' after 100 would violate the new CHECKs and abort the
-- deploy, so it is rewritten first. persona_tab_permissions and account_badges have uniqueness over the role /
-- the active badge, so a straggler that would collide with a 'host' row is dropped / revoked rather than renamed.
--
-- Not touched on purpose: `audit_logs.actor_role` (history, no CHECK), and the browser-side context key
-- `super_admin` (X-Auth-Context, the refresh_token_super_admin cookie name, /superadmin/* paths) which are not
-- role values.
--
-- Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

-- 1. Stragglers.
UPDATE public.users SET role = 'host' WHERE role = 'super_admin';

DELETE FROM public.persona_tab_permissions sa
 WHERE sa.role = 'super_admin'
   AND EXISTS (SELECT 1 FROM public.persona_tab_permissions h
                WHERE h.role = 'host' AND h.tab_key = sa.tab_key);
UPDATE public.persona_tab_permissions SET role = 'host' WHERE role = 'super_admin';

UPDATE public.account_badges sa
   SET revoked_at = COALESCE(sa.revoked_at, now())
 WHERE sa.badge_type = 'super_admin'
   AND sa.revoked_at IS NULL
   AND EXISTS (SELECT 1 FROM public.account_badges h
                WHERE h.npub = sa.npub AND h.revoked_at IS NULL AND h.id <> sa.id);
UPDATE public.account_badges SET badge_type = 'host' WHERE badge_type = 'super_admin';

UPDATE public.support_tickets SET reporter_role = 'host' WHERE reporter_role = 'super_admin';

-- 2. The CHECKs, as the full list of what each column may now hold.
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public.users
    ADD CONSTRAINT users_role_check
    CHECK (role IN ('client', 'lawyer', 'paralegal', 'tech', 'host'));

ALTER TABLE public.persona_tab_permissions DROP CONSTRAINT IF EXISTS persona_tab_permissions_role_check;
ALTER TABLE public.persona_tab_permissions
    ADD CONSTRAINT persona_tab_permissions_role_check
    CHECK (role IN ('host', 'paralegal', 'tech'));

-- Anti-lockout: the Host's rows can never be disabled. (Keeps its historical name; renaming only churns dump.sql.)
ALTER TABLE public.persona_tab_permissions DROP CONSTRAINT IF EXISTS persona_tab_permissions_super_admin_always_enabled;
ALTER TABLE public.persona_tab_permissions
    ADD CONSTRAINT persona_tab_permissions_super_admin_always_enabled
    CHECK (role <> 'host' OR enabled);

ALTER TABLE public.support_tickets DROP CONSTRAINT IF EXISTS support_tickets_reporter_role_check;
ALTER TABLE public.support_tickets
    ADD CONSTRAINT support_tickets_reporter_role_check
    CHECK (reporter_role IN ('client', 'lawyer', 'paralegal', 'tech', 'host'));

ALTER TABLE public.account_badges DROP CONSTRAINT IF EXISTS account_badges_badge_type_check;
ALTER TABLE public.account_badges
    ADD CONSTRAINT account_badges_badge_type_check
    CHECK (badge_type IN ('lawyer', 'paralegal', 'host'));

-- admin_persona_profiles.role and user_invites.invited_role (paralegal / tech) never held the Host: unchanged.
