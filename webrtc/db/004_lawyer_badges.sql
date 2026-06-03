-- Ticket 1: Add lawyer_badges table
-- Platform badge record created on Super Admin lawyer approval.
-- badge_image stores a base64 data URL (same pattern as affidavit_key, id_card_key).
-- nostr_event_id is nullable — populated separately once the client publishes
-- the kind 10777 Nostr event.

CREATE TABLE IF NOT EXISTS public.lawyer_badges (
    id             SERIAL       PRIMARY KEY,
    npub           TEXT         NOT NULL,
    issued_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    badge_image    TEXT         NOT NULL,
    submission_id  BIGINT,
    badge_version  SMALLINT     NOT NULL DEFAULT 1,
    nostr_event_id VARCHAR(64),
    CONSTRAINT lawyer_badges_npub_key UNIQUE (npub),
    FOREIGN KEY (npub)
        REFERENCES public.users(npub) ON DELETE CASCADE,
    FOREIGN KEY (submission_id)
        REFERENCES public.affidavit_screening_submissions(id) ON DELETE SET NULL
);
