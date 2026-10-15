-- slot_payments (phase 6 of the users / matters refactor, EXPAND half).
--
-- The five payment-rail columns on `lawyer_time_slots` move into a 1:1 detail table:
--   payment_tier, lightning_payment_hash, payment_proof_key, invoice_id, onchain_payment_id
-- They are mutually exclusive in practice (one or two are ever set, depending on the rail used), so each
-- new rail was another nullable column on the core scheduling table. Only 26 of the 279 slots on the
-- shared database carry any of them; a slot with none of the five (a pro bono booking, an unavailability
-- block, a plain hold) simply has no row here, and readers LEFT JOIN.
--
-- Shape follows new-db-design.md exactly: slot_id is the primary key and a foreign key with ON DELETE
-- CASCADE, and the two partial unique indexes move across. invoice_id / onchain_payment_id deliberately
-- stay plain integers with no foreign key, as they were. One index is added that the design does not list:
-- `payment_proof_key`, because api/aws.rs authorises a payment-proof download by looking a slot up BY that
-- key, which was a sequential scan of lawyer_time_slots.
--
-- EXPAND ONLY: nothing is dropped. deploy-migrate.sh requires additive migrations so that rolling an image
-- back still runs against this schema, so the old columns (and their two unique indexes) stay, kept in step
-- with the new table by triggers in BOTH directions, each guarded with pg_trigger_depth() = 0 so a mirrored
-- write does not mirror itself back. The contract migration drops the triggers and the old columns together.
-- (A row removed from slot_payments is not mirrored back. Nothing deletes one except the cascade from its
-- slot, where mirroring is pointless.)
--
-- Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

CREATE TABLE IF NOT EXISTS public.slot_payments (
    slot_id                BIGINT      PRIMARY KEY
                                       REFERENCES public.lawyer_time_slots(id) ON DELETE CASCADE,
    payment_tier           VARCHAR(32),
    lightning_payment_hash TEXT,
    payment_proof_key      TEXT,
    invoice_id             INTEGER,
    onchain_payment_id     INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_slot_payments_invoice_id
    ON public.slot_payments (invoice_id) WHERE invoice_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_slot_payments_onchain_payment_id
    ON public.slot_payments (onchain_payment_id) WHERE onchain_payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_slot_payments_proof_key
    ON public.slot_payments (payment_proof_key) WHERE payment_proof_key IS NOT NULL;

-- Backfill, BEFORE the triggers exist so it is not what does the work. ON CONFLICT DO NOTHING makes a
-- replay a no-op.
INSERT INTO public.slot_payments
       (slot_id, payment_tier, lightning_payment_hash, payment_proof_key, invoice_id, onchain_payment_id)
SELECT id, payment_tier, lightning_payment_hash, payment_proof_key, invoice_id, onchain_payment_id
  FROM public.lawyer_time_slots
 WHERE payment_tier IS NOT NULL OR lightning_payment_hash IS NOT NULL OR payment_proof_key IS NOT NULL
    OR invoice_id IS NOT NULL OR onchain_payment_id IS NOT NULL
ON CONFLICT (slot_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- lawyer_time_slots -> slot_payments: covers an older image that still writes the old columns.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lawyer_time_slots_sync_slot_payments() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.payment_tier IS NULL AND NEW.lightning_payment_hash IS NULL AND NEW.payment_proof_key IS NULL
     AND NEW.invoice_id IS NULL AND NEW.onchain_payment_id IS NULL THEN
    -- Nothing to record. On an UPDATE that cleared the columns, drop the now-empty row.
    IF TG_OP = 'UPDATE' THEN
      DELETE FROM public.slot_payments WHERE slot_id = NEW.id;
    END IF;
    RETURN NULL;
  END IF;

  INSERT INTO public.slot_payments
         (slot_id, payment_tier, lightning_payment_hash, payment_proof_key, invoice_id, onchain_payment_id)
  VALUES (NEW.id, NEW.payment_tier, NEW.lightning_payment_hash, NEW.payment_proof_key,
          NEW.invoice_id, NEW.onchain_payment_id)
  ON CONFLICT (slot_id) DO UPDATE
     SET payment_tier           = EXCLUDED.payment_tier,
         lightning_payment_hash = EXCLUDED.lightning_payment_hash,
         payment_proof_key      = EXCLUDED.payment_proof_key,
         invoice_id             = EXCLUDED.invoice_id,
         onchain_payment_id     = EXCLUDED.onchain_payment_id
   WHERE (slot_payments.payment_tier, slot_payments.lightning_payment_hash,
          slot_payments.payment_proof_key, slot_payments.invoice_id, slot_payments.onchain_payment_id)
         IS DISTINCT FROM
         (EXCLUDED.payment_tier, EXCLUDED.lightning_payment_hash, EXCLUDED.payment_proof_key,
          EXCLUDED.invoice_id, EXCLUDED.onchain_payment_id);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_lawyer_time_slots_sync_slot_payments ON public.lawyer_time_slots;
CREATE TRIGGER trg_lawyer_time_slots_sync_slot_payments
    AFTER INSERT OR UPDATE OF payment_tier, lightning_payment_hash, payment_proof_key,
                              invoice_id, onchain_payment_id
    ON public.lawyer_time_slots
    FOR EACH ROW WHEN (pg_trigger_depth() = 0)
    EXECUTE FUNCTION public.lawyer_time_slots_sync_slot_payments();

-- ---------------------------------------------------------------------------
-- slot_payments -> lawyer_time_slots: covers new code, so a rolled-back image reads current values.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.slot_payments_sync_lawyer_time_slots() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.lawyer_time_slots
     SET payment_tier           = NEW.payment_tier,
         lightning_payment_hash = NEW.lightning_payment_hash,
         payment_proof_key      = NEW.payment_proof_key,
         invoice_id             = NEW.invoice_id,
         onchain_payment_id     = NEW.onchain_payment_id
   WHERE id = NEW.slot_id
     AND (payment_tier, lightning_payment_hash, payment_proof_key, invoice_id, onchain_payment_id)
         IS DISTINCT FROM
         (NEW.payment_tier, NEW.lightning_payment_hash, NEW.payment_proof_key,
          NEW.invoice_id, NEW.onchain_payment_id);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_slot_payments_sync_lawyer_time_slots ON public.slot_payments;
CREATE TRIGGER trg_slot_payments_sync_lawyer_time_slots
    AFTER INSERT OR UPDATE ON public.slot_payments
    FOR EACH ROW WHEN (pg_trigger_depth() = 0)
    EXECUTE FUNCTION public.slot_payments_sync_lawyer_time_slots();
