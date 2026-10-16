-- Drop two dead tables (phase 1 of the users / matters refactor). DESTRUCTIVE.
--
--   lawyer_badges          superseded by account_badges (018); nothing reads or writes it.
--   split_payment_sessions the abandoned two-invoice payment flow; no reader or writer anywhere
--                          (its only reference was a to_regclass-guarded DELETE in
--                          api/user_deletion.rs, removed alongside this file).
--   lawyer_time_slots.payment_session_id + uq_lawyer_time_slots_payment_session
--                          point into split_payment_sessions and have zero code references.
--
-- SEPARATE FROM 073 ON PURPOSE. SHARED_DB_CATCHUP.md withholds exactly these drops from the
-- shared LAN DB: split_payment_sessions holds 19 real rows there and payment_session_id 8
-- values. Apply 073 to shared; do NOT apply this file to shared unless that history has been
-- archived and someone has decided to let it go. The deploy VM applies every file in order,
-- and deploy-roll.sh pg_dumps before it does.
--
-- Requires 073 first: it copies the lawyer_badges rows that never reached account_badges. The
-- guard below refuses to drop lawyer_badges while any such row remains, so running this file
-- alone cannot silently erase a badge.
--
-- Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

-- ---------------------------------------------------------------------------
-- lawyer_badges
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  unmigrated integer;
BEGIN
  IF to_regclass('public.lawyer_badges') IS NOT NULL THEN
    SELECT count(*) INTO unmigrated
    FROM public.lawyer_badges lb
    WHERE NOT EXISTS (SELECT 1 FROM public.account_badges ab WHERE ab.npub = lb.npub);

    IF unmigrated > 0 THEN
      RAISE EXCEPTION
        '% lawyer_badges row(s) have no account_badges row; apply 073_lawyer_fks_and_badge_backfill.sql first', unmigrated;
    END IF;

    DROP TABLE public.lawyer_badges;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- split_payment_sessions
-- ---------------------------------------------------------------------------
-- The unique index goes with the column; dropped explicitly first so the intent is visible.
DROP INDEX IF EXISTS public.uq_lawyer_time_slots_payment_session;
ALTER TABLE public.lawyer_time_slots DROP COLUMN IF EXISTS payment_session_id;
DROP TABLE IF EXISTS public.split_payment_sessions;
