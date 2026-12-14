-- Outbox columns for sending each support ticket to the reporter's own VisionDrafter phone as a
-- NIP-59 gift wrap (webrtc/src-rust/src/components/services/vd_report_outbox.rs). Same shape as
-- the github_* and nostr_* outbox columns (045/069): poll, claim FOR UPDATE SKIP LOCKED,
-- exponential backoff, abandon after max attempts.
--
-- Rows that exist when this runs are marked 'skipped' so the worker's first sweep does not
-- re-send every historical ticket. The columns are added with DEFAULT 'skipped' (which fills the
-- existing rows) and the default is then switched to 'pending', so re-running this never flips a
-- newer ticket to 'skipped'. 'no_npub' means the reporter has no npub to seal to.
--
-- Mirrored verbatim (minus this header) at the end of webrtc/db/dump.sql. Idempotent.

ALTER TABLE public.support_tickets
    ADD COLUMN IF NOT EXISTS vd_delivery_status VARCHAR(20) NOT NULL DEFAULT 'skipped',
    ADD COLUMN IF NOT EXISTS vd_delivery_attempts INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS vd_last_attempt_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS vd_next_attempt_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN IF NOT EXISTS vd_last_error TEXT;

ALTER TABLE public.support_tickets ALTER COLUMN vd_delivery_status SET DEFAULT 'pending';

DO $$ BEGIN
    ALTER TABLE public.support_tickets
        ADD CONSTRAINT support_tickets_vd_delivery_status_check
            CHECK (vd_delivery_status IN ('pending', 'in_flight', 'delivered', 'failed', 'abandoned', 'no_npub', 'skipped'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_support_tickets_vd_outbox
    ON public.support_tickets (vd_next_attempt_at)
    WHERE vd_delivery_status IN ('pending', 'failed');
