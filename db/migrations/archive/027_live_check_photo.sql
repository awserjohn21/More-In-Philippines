-- Live-check photo migration (AD-70: reorder lawyer signup wizard)
-- Persists the liveness-challenge photo captured during account creation so it
-- survives until the later face-comparison step, instead of only living in
-- client-side Zustand state for the duration of a single wizard step.
-- Stores a base64 data URI directly (S3 disabled), same pattern as profile_pic_url.
-- Run this against the live database before rebuilding the Rust backend.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS live_check_photo TEXT;
