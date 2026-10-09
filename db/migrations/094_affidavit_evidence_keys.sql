-- Per-submission encryption keys for lawyer verification evidence (lawyer verification via VD).
--
-- Evidence arrives encrypted under a random per-submission file key. AD stores that key only
-- wrapped under EVIDENCE_MASTER_KEY (`key_version` names which master key). The identity
-- bucket's locked retention keeps the ciphertext for ~6 months, so destroying the wrapped key
-- (`key_destroyed_at`) is what makes a decided submission unreadable at once.
-- `reviewed_hash` is the SHA-256 of what the reviewer saw, kept for audit after the files go.
-- All nullable: rows from the old plaintext flow have none of these.

ALTER TABLE public.affidavit_screening_submissions
    ADD COLUMN IF NOT EXISTS wrapped_file_key bytea,
    ADD COLUMN IF NOT EXISTS key_version      smallint,
    ADD COLUMN IF NOT EXISTS key_destroyed_at timestamptz,
    ADD COLUMN IF NOT EXISTS reviewed_hash    text;
