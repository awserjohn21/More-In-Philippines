-- Watermarked copy of approved lawyer verification evidence.
--
-- On approval AD stamps the affidavit and ID card, encrypts the stamped files under a fresh key
-- and hands them to the lawyer. AD keeps only the hash of the stamped plaintext
-- (`watermark_hash`, published as the badge's `x` tag) and the file key wrapped under the master
-- key, which the evidence shred destroys with the original keys. `watermark_files` holds each
-- stamped file's kind, mime and plaintext SHA-256 for the lawyer's download response.
-- `matched_watermark_submission_id` records an earlier submission whose stamped copy this one's
-- affidavit and ID card hash to; `watermark_issuer` is the key named by a valid stamp QR found in
-- them (this instance's or another's). All nullable: rows approved before this have none of them.

ALTER TABLE public.affidavit_screening_submissions
    ADD COLUMN IF NOT EXISTS watermark_hash                  text,
    ADD COLUMN IF NOT EXISTS watermark_file_key              bytea,
    ADD COLUMN IF NOT EXISTS watermark_key_version           smallint,
    ADD COLUMN IF NOT EXISTS watermark_affidavit_key         text,
    ADD COLUMN IF NOT EXISTS watermark_id_card_key           text,
    ADD COLUMN IF NOT EXISTS watermark_files                 jsonb,
    ADD COLUMN IF NOT EXISTS matched_watermark_submission_id bigint,
    ADD COLUMN IF NOT EXISTS watermark_issuer               text;

CREATE INDEX IF NOT EXISTS idx_affidavit_submissions_watermark_hash
    ON public.affidavit_screening_submissions (watermark_hash)
    WHERE watermark_hash IS NOT NULL;
