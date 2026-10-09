-- Contract, part 4 of 4: `lawyer_time_slots` loses the five payment-rail columns 080 moved to `slot_payments`.
--
-- payment_tier, lightning_payment_hash, payment_proof_key, invoice_id, onchain_payment_id now live ONLY in
-- slot_payments (1:1, ON DELETE CASCADE; the unique indexes on invoice_id / onchain_payment_id, the replay guard
-- that stops one payment funding two bookings, are ux_slot_payments_invoice_id / _onchain_payment_id).
-- The two-way triggers that mirrored them are dropped FIRST, since they name the columns, along with the
-- old tables' unique indexes (the column drop would remove them anyway; explicit so the intent is on the page).
--
-- Safe with the previous release's image still serving: it writes slot_payments through add_booked_slot and reads
-- it with a LEFT JOIN, never the old columns.
--
-- Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

DROP TRIGGER IF EXISTS trg_lawyer_time_slots_sync_slot_payments ON public.lawyer_time_slots;
DROP TRIGGER IF EXISTS trg_slot_payments_sync_lawyer_time_slots ON public.slot_payments;
DROP FUNCTION IF EXISTS public.lawyer_time_slots_sync_slot_payments();
DROP FUNCTION IF EXISTS public.slot_payments_sync_lawyer_time_slots();

DROP INDEX IF EXISTS public.ux_lawyer_time_slots_invoice_id;
DROP INDEX IF EXISTS public.ux_lawyer_time_slots_onchain_payment_id;

ALTER TABLE public.lawyer_time_slots
    DROP COLUMN IF EXISTS payment_tier,
    DROP COLUMN IF EXISTS lightning_payment_hash,
    DROP COLUMN IF EXISTS payment_proof_key,
    DROP COLUMN IF EXISTS invoice_id,
    DROP COLUMN IF EXISTS onchain_payment_id;
