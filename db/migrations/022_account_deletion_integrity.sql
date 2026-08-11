-- Account deletion integrity: make removing a user account actually work, and make it safe.
--
-- Problem this fixes
-- ------------------
-- Postgres foreign keys default to NO ACTION. Migrations 007-013 added nine FKs referencing
-- public.users without an ON DELETE clause, so `DELETE FROM users` fails with an FK violation
-- for essentially every real account. Two of them cover *every* tech admin --
-- tech_admin_submissions.tech_admin_id (legacy self-registered) and admin_persona_profiles.user_id
-- (invite-created) -- which means api::tech_admin_onboarding::delete_tech_admin has never been
-- able to delete anybody; it just returned an opaque 500. api::lawyer_onboarding::delete_lawyer
-- has the same latent breakage (its comment claiming "all other FK constraints on users.id have
-- CASCADE or SET NULL" predates those migrations).
--
-- Separately, refresh_tokens.user_id had no FK at all, and authentication::global_auth::refresh_token
-- never re-reads `users` -- so a deleted account's orphaned refresh_tokens row kept minting access
-- tokens for the remaining 30-day window.
--
-- Policy encoded here
-- -------------------
-- 1. OWNED DATA cascades. Rows that are meaningless without their user (their submission, their
--    profile, their calendar, their room) go away with them.
-- 2. ACTOR REFERENCES are nulled, not cascaded. Tickets, invites and escalation history are
--    records of things that happened; they outlive the person who did them. Cascading these
--    would delete tickets other people are actively working on. Three of these columns were
--    NOT NULL and are relaxed to nullable so SET NULL is possible.
-- 3. Deletion is not the default. users.deactivated_at supports reversible deactivation;
--    services::account_lifecycle::hard_delete_account refuses (409 ACCOUNT_HAS_HISTORY) for any
--    account that appears in audit_logs / support_tickets / ticket_escalation_history /
--    user_invites. Note the FK changes below mean such a DELETE would now *succeed* and silently
--    orphan the audit trail -- that code-level guard, not the FK, is what prevents it.
--
-- Constraint names are resolved from pg_constraint by (table, column) rather than assumed to
-- follow the <table>_<column>_fkey convention, because the shared LAN DB predates several of
-- these tables and may carry differently-named constraints.
--
-- Idempotent: safe to run repeatedly on an existing auto_db. Mirrored verbatim (minus this
-- header) at the end of webrtc/db/dump.sql, which is what fresh containers load.

BEGIN;

-- ---------------------------------------------------------------------------
-- A + B. Rebind every FK referencing public.users to an explicit ON DELETE action.
-- ---------------------------------------------------------------------------
--
-- CASCADE  = data owned by the user, meaningless without them.
-- SET NULL = a record of something the user did; the record outlives the actor.
--
-- rooms.room_id is the odd one out: it is both the room identifier and an FK to the owning
-- user. delete_lawyer used to DELETE that row by hand precisely because it did not cascade;
-- that manual step is removed now.
DO $$
DECLARE
    target   RECORD;
    existing TEXT;
BEGIN
    FOR target IN
        SELECT * FROM (VALUES
            -- owned data
            ('tech_admin_submissions',    'tech_admin_id',              'CASCADE'),
            ('admin_persona_profiles',    'user_id',                    'CASCADE'),
            ('calendar_events',           'owner_user_id',              'CASCADE'),
            ('rooms',                     'room_id',                    'CASCADE'),
            -- the post-deletion token-replay hole: no FK existed here at all
            ('refresh_tokens',            'user_id',                    'CASCADE'),
            -- actor references
            ('support_tickets',           'reporter_user_id',           'SET NULL'),
            ('support_tickets',           'assignee_tech_admin_id',     'SET NULL'),
            ('support_tickets',           'escalated_by_tech_admin_id', 'SET NULL'),
            ('ticket_escalation_history', 'escalated_by_tech_admin_id', 'SET NULL'),
            ('user_invites',              'created_by_user_id',         'SET NULL'),
            ('audit_logs',                'actor_user_id',              'SET NULL'),
            ('persona_tab_permissions',   'updated_by_user_id',         'SET NULL')
        ) AS t(tbl, col, on_delete)
    LOOP
        -- Skip tables absent on this database (e.g. one that never received 008).
        CONTINUE WHEN to_regclass('public.' || target.tbl) IS NULL;

        -- SET NULL is impossible while the column is NOT NULL. `DROP NOT NULL` is a no-op
        -- when it is already nullable, so this re-runs cleanly.
        IF target.on_delete = 'SET NULL' THEN
            EXECUTE format('ALTER TABLE public.%I ALTER COLUMN %I DROP NOT NULL',
                           target.tbl, target.col);
        END IF;

        -- refresh_tokens never had an FK, so it can hold rows pointing at users that no
        -- longer exist. Those orphans ARE the replay hazard, and they would also fail
        -- validation of the new constraint. Clear them before binding.
        IF target.on_delete = 'CASCADE' THEN
            EXECUTE format(
                'DELETE FROM public.%I t WHERE t.%I IS NOT NULL
                   AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = t.%I)',
                target.tbl, target.col, target.col);
        END IF;

        FOR existing IN
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_attribute a
              ON a.attrelid = c.conrelid
             AND a.attnum = c.conkey[1]
            WHERE c.contype = 'f'
              AND c.conrelid = ('public.' || target.tbl)::regclass
              AND c.confrelid = 'public.users'::regclass
              AND array_length(c.conkey, 1) = 1
              AND a.attname = target.col
        LOOP
            EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', target.tbl, existing);
        END LOOP;

        EXECUTE format(
            'ALTER TABLE public.%I ADD CONSTRAINT %I
               FOREIGN KEY (%I) REFERENCES public.users(id) ON DELETE %s',
            target.tbl, target.tbl || '_' || target.col || '_fkey',
            target.col, target.on_delete);
    END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- C. Reversible deactivation on users
-- ---------------------------------------------------------------------------

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS deactivated_by_user_id INTEGER;

-- Self-referential: the Host who deactivated an account may themselves be removed later.
ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_deactivated_by_user_id_fkey;
ALTER TABLE public.users
  ADD CONSTRAINT users_deactivated_by_user_id_fkey
    FOREIGN KEY (deactivated_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_users_active
  ON public.users (id) WHERE deactivated_at IS NULL;

COMMIT;
