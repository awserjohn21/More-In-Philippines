-- Partial indexes covering the two attachment-lifecycle sweep predicates
-- (services/attachment_lifecycle.rs, AD-101 Phase 6) and the new recovery-panel
-- list endpoint (api/blossom.rs's list_conversation_attachments).
--
-- `blobs` (050_blossom_attachments.sql) has indexes only on conversation_id and
-- uploader_user_id today; neither sweep predicate is covered. The two sweeps
-- partition the table on `withdrawn_at IS NULL`, so each index only ever needs
-- to cover its own half:
--   - withdraw_stale: WHERE withdrawn_at IS NULL AND last_accessed_at < ...
--   - erase_withdrawn: WHERE withdrawn_at IS NOT NULL AND withdrawn_at < ...
--
-- Motivated less by current row counts than by withdraw_stale's UPDATE ...
-- RETURNING having no LIMIT -- it takes row locks across an arbitrary slice of
-- the table on every hourly sweep, and it's the one query here that scales
-- with total blob count rather than with the withdrawn subset.
--
-- The new attachments-list query (WHERE conversation_id = $1) needs nothing new
-- -- already covered by blobs_conversation_id_idx.
--
-- Idempotent: safe to run on an existing auto_db.

CREATE INDEX IF NOT EXISTS blobs_live_last_accessed_idx
    ON public.blobs (last_accessed_at)
    WHERE withdrawn_at IS NULL;

CREATE INDEX IF NOT EXISTS blobs_withdrawn_at_idx
    ON public.blobs (withdrawn_at)
    WHERE withdrawn_at IS NOT NULL;
