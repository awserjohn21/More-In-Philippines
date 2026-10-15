-- Lost-key reports: one row per "I lost my device" report from a lawyer, so the Host / paralegals
-- can review it. The report itself still revokes the lawyer at once (lawyer_approval_requests ->
-- 'compromised'); this table records the review that follows: reinstate the key, move the account
-- to a new key (linking), or decline.
--
-- reported_npub is the key at report time. After a move the account row carries the new npub, so
-- this is what keeps the old key recognised (and refused) at login and signup.
-- At most one pending report per user. Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies
-- the transaction.

CREATE TABLE IF NOT EXISTS public.lost_key_reports (
    id                 BIGSERIAL    PRIMARY KEY,
    user_id            INTEGER      NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    reported_npub      TEXT         NOT NULL,
    reported_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    status             VARCHAR(16)  NOT NULL DEFAULT 'pending'
                                    CONSTRAINT lost_key_reports_status_check
                                    CHECK (status IN ('pending', 'reinstated', 'moved', 'declined')),
    decided_by_user_id INTEGER      REFERENCES public.users(id) ON DELETE SET NULL,
    decided_at         TIMESTAMPTZ,
    new_npub           TEXT,
    decision_note      TEXT         CONSTRAINT lost_key_reports_note_len_check
                                    CHECK (decision_note IS NULL OR char_length(decision_note) <= 500)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_lost_key_reports_one_pending
    ON public.lost_key_reports (user_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_lost_key_reports_reported_npub
    ON public.lost_key_reports (reported_npub);
