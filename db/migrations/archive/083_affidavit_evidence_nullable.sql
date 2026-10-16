-- Let the lawyer verification evidence be cleared once a decision has been made.
--
-- `affidavit_key` and `id_card_key` were `NOT NULL`, which made the row permanently point at a
-- stored document. That is the right constraint while a submission is awaiting review and the
-- wrong one afterwards: an approved or rejected submission has no further use for the affidavit,
-- the identification card or the verification photograph, and those three are the most sensitive
-- objects the platform holds. `selfie_key` was already nullable.
--
-- The accompanying sweep (`services/affidavit_evidence_retention.rs`) deletes the stored objects
-- and then nulls these columns, so a NULL key means the evidence is gone rather than that it was
-- never supplied. `status` still records the decision and `reviewer_notes` still records the
-- reasoning, so what the reviewer concluded survives; only the documents behind it do not.
--
-- Dropping NOT NULL is safe for a rollback: every existing row still carries its key, and an
-- older image reading these columns is unaffected until the sweep actually clears one.

ALTER TABLE public.affidavit_screening_submissions
    ALTER COLUMN affidavit_key DROP NOT NULL,
    ALTER COLUMN id_card_key DROP NOT NULL;
