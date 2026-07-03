-- 003_split_payment_atomicity.sql
--
-- Makes the non-custodial split Lightning payment flow atomic & resumable:
--   * attorney_ack — client's acknowledgement that the (last) attorney leg was paid,
--     used to complete the booking for lawyer wallets that expose no LUD-21 verify URL.
--   * cancelled / refund_url — cancellation + BTCPay pull-payment (refund) link for the
--     custodial platform fee when the client backs out before paying the attorney.
--   * unique index on lawyer_time_slots.payment_session_id — lets /add_booked_slot be
--     idempotent (ON CONFLICT DO NOTHING) so a reload can safely re-create the booking
--     without ever producing a duplicate slot.

ALTER TABLE public.split_payment_sessions
    ADD COLUMN IF NOT EXISTS attorney_ack boolean DEFAULT false,
    ADD COLUMN IF NOT EXISTS cancelled    boolean DEFAULT false,
    ADD COLUMN IF NOT EXISTS refund_url   text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_lawyer_time_slots_payment_session
    ON public.lawyer_time_slots (payment_session_id)
    WHERE payment_session_id IS NOT NULL;
