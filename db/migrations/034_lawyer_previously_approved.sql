-- 032_lawyer_previously_approved.sql
--
-- Hardening audit finding #1 (Critical): the inactive-lawyer auto-cleanup worker's
-- eligibility check (`approval_status IN ('pending', 'rejected')`) tracks only the
-- CURRENT status. `reject_lawyer` has no guard preventing it from being called on an
-- already-`approved` lawyer, so a Super Admin/Paralegal action that revokes an approved
-- lawyer's status (e.g. a disciplinary/license action) makes that account
-- indistinguishable from one that was "never approved" -- violating AC #1/#3, which
-- promise approved accounts (and, by extension, accounts that were ever approved) are
-- never eligible for automatic deletion.
--
-- Adds a one-way historical flag: once true, never cleared by any code path. Backfills
-- true for every account that is currently `approved`, so existing approved lawyers stay
-- protected even if later rejected.
--
-- Backfill gap this closes: a lawyer approved-then-rejected *before* this migration runs
-- is currently `approval_status = 'rejected'`, so the first backfill alone would miss them
-- -- exactly the "reject on an already-approved lawyer" scenario described above, just for
-- rows that predate this migration instead of postdate it. `lawyer_badges` is one durable
-- signal that survives a later rejection: it is written unconditionally by
-- `attempt_badge_generation` on every successful `approve_lawyer` call and is never
-- touched by `reject_lawyer`, so a lawyer_badges row for a given npub means "approved at
-- least once," regardless of current status.
--
-- `attempt_badge_generation` is itself best-effort (runs after the approval transaction
-- already committed, swallows its own errors) -- so a lawyer can be approved, have badge
-- generation fail silently, and later be rejected, leaving no lawyer_badges row at all.
-- `affidavit_screening_submissions.status = 'approved'` closes that residual gap: it is
-- set inside the same transaction as `approval_status = 'approved'` (see approve_lawyer),
-- keyed by lawyer_id rather than npub, and independent of whether badge generation ever
-- ran. A submission row can stay `approved` even if a later, different submission for the
-- same lawyer was subsequently rejected, so it survives exactly the failure mode the badge
-- signal can miss. Not a perfect guarantee (no dedicated approval-history table exists),
-- but combined with the badge signal it covers both known gaps.
--
-- Idempotent: safe to re-run.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS previously_approved BOOLEAN NOT NULL DEFAULT false;

UPDATE public.users
   SET previously_approved = true
 WHERE approval_status = 'approved'
   AND previously_approved = false;

-- Guarded: 074 drops lawyer_badges, so on a database built after that this table is gone.
-- Unguarded, this statement aborts the whole file under `psql -v ON_ERROR_STOP=1` (the
-- SHARED_DB_CATCHUP.md procedure) -- after ADD COLUMN but before the affidavit backfill below,
-- leaving approved-then-rejected lawyers without the flag and exposed to the inactive-account
-- cleanup worker. plpgsql plans lazily, so the static UPDATE is never parsed against a missing
-- table unless the branch is taken.
DO $$ BEGIN
  IF to_regclass('public.lawyer_badges') IS NOT NULL THEN
    UPDATE public.users u
       SET previously_approved = true
      FROM public.lawyer_badges b
     WHERE b.npub = u.npub
       AND u.previously_approved = false;
  END IF;
END $$;

UPDATE public.users u
   SET previously_approved = true
  FROM public.affidavit_screening_submissions s
 WHERE s.lawyer_id = u.id
   AND s.status = 'approved'
   AND u.previously_approved = false;
