-- 062_booking_reschedule_refunds.sql
--
-- Adds client-initiated booking reschedule requests and a refund-tracking table for
-- cancelled paid bookings (both client- and lawyer-initiated cancellation). Also adds
-- the on-chain payment -> booking binding that Lightning already has via invoice_id
-- (migration 041), so a cancelled on-chain-paid booking can locate its payment.
--
-- booking_reschedule_requests: a client proposes a new time for an existing booking;
-- the booking's actual start_time/end_time do not change until the lawyer accepts.
-- Only one PENDING request is allowed per booking at a time, enforced by a partial
-- unique index rather than application logic.
--
-- refund_requests: a lightweight record of "this booking needs a refund". The
-- platform is non-custodial for Lightning (client pays the lawyer's own wallet
-- directly, per docs/LIGHTNING_PAYMENT_METHODS_COMPARISON.md) and forwards on-chain
-- funds to the lawyer within ~60s, so by cancellation time the money is always with
-- the lawyer, never the platform. A refund is therefore lawyer-paid and
-- platform-brokered: we mint a BOLT11 against the client's own lightning address
-- (users.lightning_contact) and the lawyer pays it from their own wallet. The
-- platform never takes custody of the refund either.
--
-- amount_sats/original_rail/original_payment_tier are a SNAPSHOT, not a live join --
-- invoices rows are hard-DELETEd on expiry (paywall services/invoice.rs
-- cleanup_expired_invoices), so a refund record that only stored invoice_id would be
-- at risk of losing its amount if it outlives the invoice's retention window.
--
-- Manual-proof payments (payment_proof_key IS NOT NULL, or payment_tier IN
-- ('lud16_manual_confirm', 'external_zap_only')) intentionally get NO refund_requests
-- row -- there is no automated verification for that rail, so client and lawyer are
-- left to resolve it between themselves.

CREATE TABLE IF NOT EXISTS public.booking_reschedule_requests (
    id                   BIGSERIAL PRIMARY KEY,
    slot_id              BIGINT NOT NULL REFERENCES public.lawyer_time_slots(id) ON DELETE CASCADE,
    requested_by_user_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
    requested_start_time TIMESTAMPTZ NOT NULL,
    requested_end_time   TIMESTAMPTZ NOT NULL,
    status               VARCHAR(16) NOT NULL DEFAULT 'pending',
    reason               TEXT,
    decided_at           TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT brr_status_check CHECK (status IN ('pending', 'accepted', 'declined', 'withdrawn')),
    CONSTRAINT brr_valid_time_range CHECK (requested_end_time > requested_start_time)
);

-- Only one pending request per booking, enforced at the DB level.
CREATE UNIQUE INDEX IF NOT EXISTS ux_brr_one_pending_per_slot
    ON public.booking_reschedule_requests (slot_id)
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_brr_slot_id
    ON public.booking_reschedule_requests (slot_id);

-- No DB trigger for updated_at: this codebase manages that column explicitly in
-- application UPDATE statements everywhere else (no trigger exists anywhere in
-- dump.sql today) -- Rust call sites must SET updated_at = CURRENT_TIMESTAMP themselves.

CREATE TABLE IF NOT EXISTS public.refund_requests (
    id                          BIGSERIAL PRIMARY KEY,
    slot_id                     BIGINT NOT NULL REFERENCES public.lawyer_time_slots(id) ON DELETE CASCADE,
    client_id                   BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
    lawyer_id                   BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
    original_rail               VARCHAR(16) NOT NULL,
    original_payment_tier       TEXT,
    amount_sats                 BIGINT NOT NULL,
    source_invoice_id           INTEGER,
    source_onchain_payment_id   INTEGER,
    cancelled_by                VARCHAR(16) NOT NULL,
    destination_lnaddr          TEXT,
    refund_bolt11               TEXT,
    refund_payment_hash         TEXT,
    verify_url                  TEXT,
    verification_method         TEXT,
    status                      VARCHAR(32) NOT NULL DEFAULT 'pending',
    settled_at                  TIMESTAMPTZ,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT rr_status_check CHECK (status IN (
        'needs_client_lightning_address', 'pending', 'awaiting_payment', 'settled', 'cancelled'
    )),
    CONSTRAINT rr_rail_check CHECK (original_rail IN ('lightning', 'onchain')),
    CONSTRAINT rr_cancelled_by_check CHECK (cancelled_by IN ('client', 'lawyer'))
);

-- Set only when verification_method = 'nip57': the client wallet's own advertised zapper
-- pubkey (from the LNURL callback's `nostrPubkey`), needed to check an incoming zap
-- receipt's signer. Mirrors invoices.nip57_zapper_pubkey (migration 033). ALTER rather
-- than an inline column so re-running this migration stays idempotent regardless of
-- whether refund_requests already existed without it.
ALTER TABLE public.refund_requests
    ADD COLUMN IF NOT EXISTS nip57_zapper_pubkey TEXT;

-- At most one open (non-cancelled) refund record per booking.
CREATE UNIQUE INDEX IF NOT EXISTS ux_rr_one_open_per_slot
    ON public.refund_requests (slot_id)
    WHERE status <> 'cancelled';

CREATE INDEX IF NOT EXISTS idx_rr_slot_id
    ON public.refund_requests (slot_id);
CREATE INDEX IF NOT EXISTS idx_rr_status
    ON public.refund_requests (status);

-- On-chain payment -> booking binding, mirroring migration 041's invoice_id pattern.
ALTER TABLE public.lawyer_time_slots
    ADD COLUMN IF NOT EXISTS onchain_payment_id INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS ux_lawyer_time_slots_onchain_payment_id
    ON public.lawyer_time_slots (onchain_payment_id)
    WHERE onchain_payment_id IS NOT NULL;
