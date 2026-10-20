ALTER TABLE public.invoices
    ADD COLUMN IF NOT EXISTS client_id BIGINT,
    ADD COLUMN IF NOT EXISTS payment_tier TEXT;
ALTER TABLE public.lawyer_time_slots
    ADD COLUMN IF NOT EXISTS invoice_id INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS ux_lawyer_time_slots_invoice_id
    ON public.lawyer_time_slots (invoice_id) WHERE invoice_id IS NOT NULL;
