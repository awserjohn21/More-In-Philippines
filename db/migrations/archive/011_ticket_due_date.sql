-- Server-computed SLA deadline for support tickets, for Tech Admin's ticket-deadline calendar.
-- support_tickets was created by migration 007; is_urgent/needs_attention already exist
-- there and are left untouched — the SLA worker keys on is_urgent, not due_date.
-- Idempotent: safe to run on an existing auto_db.

ALTER TABLE public.support_tickets
  ADD COLUMN IF NOT EXISTS due_date TIMESTAMP WITH TIME ZONE;

CREATE INDEX IF NOT EXISTS idx_support_tickets_due_date
  ON public.support_tickets (due_date);