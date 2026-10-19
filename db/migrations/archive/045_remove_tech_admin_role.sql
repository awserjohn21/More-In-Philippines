-- Remove the Tech Admin role (issue #272 / AD-100). Ticket escalation moves entirely to
-- GitHub: the Rust backend now files a GitHub issue per ticket via a background outbox
-- worker (services::github_issue_outbox), and there is no more in-platform ticket board
-- (claim/unclaim/resolve/reassign/escalate/due-date/SLA) for a Tech Admin to operate.
-- With that surface gone, the persona itself has no remaining purpose.
--
-- Every existing tech_admin account is converted to paralegal rather than deleted or
-- deactivated -- they remain staff with a working Host Dashboard login, just without the
-- ticket-board tabs. Unredeemed tech_admin invites and tech_admin badges convert the same
-- way. Data conversion always runs before the CHECK it feeds is narrowed, since a narrowed
-- CHECK validates every existing row.
--
-- Run this against the live database before rebuilding the Rust backend -- the new
-- `create_ticket`/outbox code queries columns this migration adds and no longer selects
-- columns/tables it drops. Idempotent: safe to run repeatedly on an existing auto_db.
--
-- DESTRUCTIVE: drops `assignee_tech_admin_id`, `escalated_by_tech_admin_id`, the whole
-- ticket-board lifecycle columns on `support_tickets`, and the `ticket_escalation_history` /
-- `tech_admin_submissions` tables outright. Back up before applying to any database holding
-- real rows (see db/migrations/SHARED_DB_CATCHUP.md).
--
-- Mirrored verbatim (minus this header) at the end of webrtc/db/dump.sql, which is what
-- fresh containers load.
--
-- Deliberately NOT wrapped in one BEGIN/COMMIT (unlike 022): CI's code-quality job loads
-- dump.sql -- which already reflects this migration's end state -- and then replays every
-- migration file on top unconditionally, including this one, purely to give `cargo sqlx
-- prepare` a live schema. On that replay, section H's escalation_reference_url backfill
-- necessarily hits a column dump.sql already dropped. Verified live (docker postgres:16):
-- wrapping the whole file in one transaction let that one failure roll back everything
-- else in it, including section A's is_tech_admin drop -- silently leaving is_tech_admin
-- back on `users` in the replay-scratch schema `cargo sqlx prepare` type-checks against.
-- Each statement here commits independently instead, and the one statement that can
-- legitimately hit an already-dropped column (H's backfill) is itself guarded below.

-- ---------------------------------------------------------------------------
-- A. Accounts: convert tech_admin -> paralegal, then drop the tech_admin columns.
-- ---------------------------------------------------------------------------

-- Exclude super_admin rows: the Postman fixture (and any real Super Admin who also carries
-- is_tech_admin/is_head_tech_admin from historical seeding) must not gain a spurious
-- paralegal flag it never asked for. Guarded: a genuine re-run after this migration has
-- already dropped these columns once must stay a no-op, not an error.
DO $$ BEGIN
  UPDATE public.users
     SET is_paralegal = true
   WHERE is_tech_admin = true
     AND is_super_admin = false;
EXCEPTION WHEN undefined_column THEN NULL;
END $$;

DO $$ BEGIN
  UPDATE public.users SET is_head_tech_admin = false WHERE is_head_tech_admin = true;
EXCEPTION WHEN undefined_column THEN NULL;
END $$;

DROP INDEX IF EXISTS public.uq_users_single_head_tech_admin;

ALTER TABLE public.users
  DROP COLUMN IF EXISTS is_head_tech_admin,
  DROP COLUMN IF EXISTS is_tech_admin;

-- ---------------------------------------------------------------------------
-- B. Invites: rewrite tech_admin -> paralegal, then narrow the role CHECK.
-- ---------------------------------------------------------------------------

-- Every row, not just pending ones: a narrowed single-value CHECK validates the whole
-- table, so a historical used/revoked tech_admin invite would abort the ALTER otherwise.
UPDATE public.user_invites SET invited_role = 'paralegal' WHERE invited_role = 'tech_admin';

ALTER TABLE public.user_invites
  DROP CONSTRAINT IF EXISTS user_invites_invited_role_check;
ALTER TABLE public.user_invites
  ADD CONSTRAINT user_invites_invited_role_check
    CHECK (invited_role IN ('paralegal'));

-- ---------------------------------------------------------------------------
-- C. admin_persona_profiles: same rewrite-then-narrow shape.
-- ---------------------------------------------------------------------------

UPDATE public.admin_persona_profiles SET role = 'paralegal' WHERE role = 'tech_admin';

ALTER TABLE public.admin_persona_profiles
  DROP CONSTRAINT IF EXISTS admin_persona_profiles_role_check;
ALTER TABLE public.admin_persona_profiles
  ADD CONSTRAINT admin_persona_profiles_role_check
    CHECK (role IN ('paralegal'));

-- ---------------------------------------------------------------------------
-- D. Badges: relabel and revoke tech_admin badges, then narrow the type CHECK.
-- ---------------------------------------------------------------------------

-- Revoking (not just relabelling) lets the existing lazy `_if_absent` backfill in
-- unified_auth::gate_and_issue_session reissue a correct "PARALEGAL" JPEG on next login,
-- rather than leaving the stale "TECH ADMIN" image live under a relabelled row.
-- uq_account_badges_active is partial on revoked_at IS NULL, so revoking first cannot
-- collide with the fresh row the backfill inserts.
UPDATE public.account_badges
   SET badge_type = 'paralegal',
       revoked_at = COALESCE(revoked_at, NOW())
 WHERE badge_type = 'tech_admin';

ALTER TABLE public.account_badges
  DROP CONSTRAINT IF EXISTS account_badges_badge_type_check;
ALTER TABLE public.account_badges
  ADD CONSTRAINT account_badges_badge_type_check
    CHECK (badge_type IN ('lawyer', 'paralegal', 'super_admin'));

-- ---------------------------------------------------------------------------
-- E. persona_tab_permissions: drop tech_admin rows and the two removed tabs, narrow CHECK.
-- ---------------------------------------------------------------------------

DELETE FROM public.persona_tab_permissions WHERE role = 'tech_admin';
DELETE FROM public.persona_tab_permissions WHERE tab_key IN ('tickets', 'techadmin_calendar');

ALTER TABLE public.persona_tab_permissions
  DROP CONSTRAINT IF EXISTS persona_tab_permissions_role_check;
ALTER TABLE public.persona_tab_permissions
  ADD CONSTRAINT persona_tab_permissions_role_check
    CHECK (role IN ('super_admin', 'paralegal'));

-- persona_tab_permissions_super_admin_always_enabled (021) is role-agnostic and stays as-is.

-- ---------------------------------------------------------------------------
-- F. support_tickets.reporter_role: rewrite tech_admin -> paralegal, narrow CHECK.
-- ---------------------------------------------------------------------------

UPDATE public.support_tickets SET reporter_role = 'paralegal' WHERE reporter_role = 'tech_admin';

ALTER TABLE public.support_tickets
  DROP CONSTRAINT IF EXISTS support_tickets_reporter_role_check;
ALTER TABLE public.support_tickets
  ADD CONSTRAINT support_tickets_reporter_role_check
    CHECK (reporter_role IN ('client', 'lawyer', 'paralegal', 'super_admin'));

-- ---------------------------------------------------------------------------
-- G. support_tickets: new GitHub-issue outbox columns. Added before H so the backfill in H
--    has somewhere to copy the old escalation_reference_url into.
-- ---------------------------------------------------------------------------

ALTER TABLE public.support_tickets
  ADD COLUMN IF NOT EXISTS github_issue_url         TEXT,
  ADD COLUMN IF NOT EXISTS github_issue_number       INTEGER,
  ADD COLUMN IF NOT EXISTS github_delivery_status    VARCHAR(20) NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS github_delivery_attempts  INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS github_last_attempt_at    TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS github_next_attempt_at    TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN IF NOT EXISTS github_last_error         TEXT;

DO $$ BEGIN
  ALTER TABLE public.support_tickets
    ADD CONSTRAINT support_tickets_github_delivery_status_check
      CHECK (github_delivery_status IN ('pending', 'in_flight', 'delivered', 'failed', 'abandoned', 'skipped'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Outbox worker's claim query filters on this; partial so delivered/abandoned/skipped rows
-- (the overwhelming majority over time) never bloat the index.
CREATE INDEX IF NOT EXISTS idx_support_tickets_github_outbox
  ON public.support_tickets (github_next_attempt_at)
  WHERE github_delivery_status IN ('pending', 'failed');

-- ---------------------------------------------------------------------------
-- H. Backfill from the old escalation columns, then drop the whole ticket-board lifecycle.
-- ---------------------------------------------------------------------------

-- Preserve any GitHub URL a ticket was already hand-escalated to, so history isn't lost.
-- Guarded: on a genuine re-run (or CI's migration replay atop a dump.sql snapshot that
-- already applied this migration) escalation_reference_url no longer exists, having been
-- dropped by this same section further down -- undefined_column is expected there and
-- means there is nothing left to backfill.
DO $$ BEGIN
  UPDATE public.support_tickets
     SET github_issue_url = escalation_reference_url,
         github_delivery_status = 'delivered'
   WHERE escalation_reference_url IS NOT NULL
     AND github_issue_url IS NULL;
EXCEPTION WHEN undefined_column THEN NULL;
END $$;

-- Load-bearing: every ticket that predates this migration and was never escalated is
-- historical, not a new report. Without this, the outbox worker's very first sweep would
-- file one GitHub issue per pre-existing row in the table.
UPDATE public.support_tickets
   SET github_delivery_status = 'skipped'
 WHERE github_issue_url IS NULL
   AND github_delivery_status = 'pending';

ALTER TABLE public.support_tickets
  DROP COLUMN IF EXISTS assignee_tech_admin_id,
  DROP COLUMN IF EXISTS escalated_by_tech_admin_id,
  DROP COLUMN IF EXISTS escalated_at,
  DROP COLUMN IF EXISTS escalation_title,
  DROP COLUMN IF EXISTS escalation_body,
  DROP COLUMN IF EXISTS escalation_urgency,
  DROP COLUMN IF EXISTS escalation_delivery_status,
  DROP COLUMN IF EXISTS escalation_reference_url,
  DROP COLUMN IF EXISTS status,
  DROP COLUMN IF EXISTS resolution_notes,
  DROP COLUMN IF EXISTS resolved_at,
  DROP COLUMN IF EXISTS needs_attention,
  DROP COLUMN IF EXISTS due_date;

-- DROP COLUMN status implicitly drops support_tickets_status_check with it.
DROP INDEX IF EXISTS public.idx_support_tickets_assignee;
DROP INDEX IF EXISTS public.idx_support_tickets_status;
DROP INDEX IF EXISTS public.idx_support_tickets_due_date;

-- ---------------------------------------------------------------------------
-- I. Drop tables owned entirely by the removed board / persona.
-- ---------------------------------------------------------------------------

DROP TABLE IF EXISTS public.ticket_escalation_history;
DROP TABLE IF EXISTS public.tech_admin_submissions;