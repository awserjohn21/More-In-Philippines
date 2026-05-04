-- Super Admin Authorization Gate migration
-- Run this against the live database before rebuilding the Rust backend.
-- Existing lawyers and clients keep approval_status = 'approved' (no lockout).

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS is_super_admin BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20) NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS rejection_feedback TEXT;

-- Idempotent constraint creation
DO $$ BEGIN
  ALTER TABLE public.users
    ADD CONSTRAINT users_approval_status_check
    CHECK (approval_status IN ('pending', 'approved', 'rejected'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Seed: promote a user to Super Admin (replace with actual npub)
-- UPDATE public.users SET is_super_admin = true WHERE npub = 'npub1...';
