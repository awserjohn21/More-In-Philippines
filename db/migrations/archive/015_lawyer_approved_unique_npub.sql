-- Defensive DB-level backstop requested in PR review: prevents an approved lawyer row
-- from ever being duplicated by npub. Mirrors the uq_users_single_head_tech_admin
-- pattern from 007_tech_admin_tickets.sql. Idempotent: safe to run on an existing auto_db.

DO $$ BEGIN
  CREATE UNIQUE INDEX uq_users_lawyer_approved
    ON public.users (npub)
    WHERE is_lawyer = true AND approval_status = 'approved';
EXCEPTION WHEN duplicate_table THEN NULL;
END $$;
