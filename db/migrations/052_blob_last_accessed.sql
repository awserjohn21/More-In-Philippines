-- 052_blob_last_accessed.sql
--
-- AD-101 Phase 6: adds `last_accessed_at` to `blobs`, the signal the new lifecycle sweeper
-- (`services::attachment_lifecycle`) withdraws on -- "a short active window, ~7 days unaccessed"
-- per the plan means unaccessed, not merely un-downloaded-once, so this needs its own column
-- rather than reusing `uploaded_at`. Defaults to `now()` so existing rows (all uploaded before
-- this migration existed) start their withdrawal countdown from today, not from their original
-- upload time -- the intent is "7 days of no activity", not "retroactively stale".
--
-- Bumped by `api/blossom.rs`'s `get_blob` on every successful, authorized, non-withdrawn read,
-- and by `restore_blob` on a successful restore (so a just-restored attachment isn't eligible
-- to be withdrawn again on the very next sweep).

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'blobs' AND column_name = 'last_accessed_at'
    ) THEN
        ALTER TABLE blobs ADD COLUMN last_accessed_at TIMESTAMPTZ NOT NULL DEFAULT now();
    END IF;
END $$;
