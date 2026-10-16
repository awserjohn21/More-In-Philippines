-- Two Super Admin review signals for lawyer affidavit verification, previously computed
-- but discarded rather than persisted:
--
-- 1. `face_match_distance` — the face-api.js distance between the live-check photo and the
--    reference photo (ID card or IBP registry photo). Computed client-side in
--    faceVerification.tsx today, but only a derived pass/fail boolean (distance < 0.5) was
--    ever used; the actual score never reached the backend. Storing the raw distance (not a
--    pre-computed boolean) keeps the pass/fail threshold adjustable without a migration.
-- 2. `verified_registry_url` — the lawyer's IBP verification page URL, decoded from their QR
--    code and used server-side to fetch their registry record, then thrown away. Distinct
--    from the existing `lawyer_registry_website` (lawyer-self-reported, published via their
--    Nostr profile) — this column is only ever set when IBP verification actually succeeded,
--    so its mere presence is itself the "verified" signal.
--
-- Idempotent: safe to run on an existing auto_db.

ALTER TABLE public.affidavit_screening_submissions
  ADD COLUMN IF NOT EXISTS face_match_distance DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS verified_registry_url TEXT;
