-- Remove the end-user account badge (product decision, 2026-07-24).
-- A badge attests role and standing; self-registration vouches for nothing, so the
-- end_user badge carried no information. Badges now cover the four vouched-for roles
-- only: lawyer (Super Admin/Paralegal approval), tech_admin + paralegal (invite), and
-- super_admin (seeded, lazy on first login).
-- Run this against the live database before rebuilding the Rust backend.
-- Idempotent: safe to run on an existing auto_db, and safe to re-run.

-- Verified at drafting time: zero end_user rows exist in any environment. These two
-- statements are a safety net for the gap between drafting and applying. The UPDATE
-- makes the revocation visible to anything reading active-badge state before the rows
-- are removed; the DELETE is what actually permits the tightened CHECK below.
UPDATE public.account_badges
   SET revoked_at = NOW()
 WHERE badge_type = 'end_user' AND revoked_at IS NULL;

DELETE FROM public.account_badges WHERE badge_type = 'end_user';

-- Tighten the closed enum to the four remaining roles. Mirrors VALID_BADGE_TYPES in
-- src-rust/src/components/services/badge_issuance.rs -- keep the two in sync.
ALTER TABLE public.account_badges
  DROP CONSTRAINT IF EXISTS account_badges_badge_type_check;

ALTER TABLE public.account_badges
  ADD CONSTRAINT account_badges_badge_type_check
    CHECK (badge_type IN ('lawyer', 'tech_admin', 'paralegal', 'super_admin'));