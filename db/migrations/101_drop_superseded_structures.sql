-- Contract, part 1 of 4: structures that earlier phases superseded and that nothing reads or writes any more.
--
-- Safe to run with the previous release's image still serving (the rollback target): none of the objects below
-- is referenced by its code. Verified with grep over src-rust (+ paywall) for each name before dropping.
--
--   approval view            old name for `probono_requests`; superseded by that table, no reader.
--   tickets view             old name for `case_documents` (the "ticket" vocabulary is gone); no reader.
--   referrals.booking_id     a referral hangs off a matter (073/075), not a time slot. Its FK and the
--                            (booking_id, referred_to_lawyer_id) unique index go with it.
--   lawyer_practice_areas    the free-text `practice_area` was replaced by `practice_area_id` -> practice_areas;
--     .practice_area         its unique index goes with it. The id-based unique index stays.
--   invoices.platform_wallet a per-invoice copy of the platform's wallet, never read; the value lives in
--                            platform_payment_config. The paywall's INSERT already omits it.
--
-- Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

DROP VIEW IF EXISTS public.approval;
DROP VIEW IF EXISTS public.tickets;

-- (dropping the column also drops uq_referral_booking_recipient, a UNIQUE constraint over it)
ALTER TABLE public.referrals DROP COLUMN IF EXISTS booking_id;

ALTER TABLE public.lawyer_practice_areas DROP COLUMN IF EXISTS practice_area;

ALTER TABLE public.invoices DROP COLUMN IF EXISTS platform_wallet;
