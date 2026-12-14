-- Retry/backoff outbox for publishing the kind-30777 lawyer badge to Nostr relays
-- (webrtc/src-rust/src/components/services/nostr_badge_outbox.rs). Today's
-- publish_lawyer_badge_with_status() call is fire-and-forget, synchronous with
-- approval: a misconfigured HOST_OPERATOR_NSEC/HOST_BADGE_RELAYS or a transient
-- relay failure at that exact moment means the badge silently never reaches
-- Nostr, with no retry. Mirrors the exact shape of support_tickets'
-- github_delivery_status/attempts/next_attempt_at/last_error outbox columns
-- (047/045) -- see services::github_issue_outbox for the worker pattern this
-- copies (poll, claim FOR UPDATE SKIP LOCKED, exponential backoff, abandon after
-- max attempts).
--
-- Backfill: any existing row that already has nostr_event_id set already
-- succeeded under the old synchronous call -- mark it 'delivered' so the new
-- worker doesn't re-publish it. Everything else starts 'pending' (including
-- already-issued badges that never got a Nostr publish attempt, or whose
-- attempt failed silently) so the worker's first sweep gives them a real,
-- retried shot at publishing.
--
-- Mirrored verbatim (minus this header) at the end of webrtc/db/dump.sql, which
-- is what fresh containers load. Idempotent: safe to run repeatedly.

ALTER TABLE public.account_badges
    ADD COLUMN IF NOT EXISTS nostr_delivery_status VARCHAR(20) NOT NULL DEFAULT 'pending',
    ADD COLUMN IF NOT EXISTS nostr_delivery_attempts INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS nostr_last_attempt_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS nostr_next_attempt_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN IF NOT EXISTS nostr_last_error TEXT;

DO $$ BEGIN
    ALTER TABLE public.account_badges
        ADD CONSTRAINT account_badges_nostr_delivery_status_check
            CHECK (nostr_delivery_status IN ('pending', 'in_flight', 'delivered', 'failed', 'abandoned'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

UPDATE public.account_badges
SET nostr_delivery_status = 'delivered'
WHERE nostr_event_id IS NOT NULL AND nostr_delivery_status = 'pending';
