-- Lawyer directory names: the name verified at approval, and the last Nostr display name the
-- lawyer saved through MIL - Online (fallback when relays are unreachable). Idempotent; no BEGIN/COMMIT.

ALTER TABLE public.lawyer_profiles
    ADD COLUMN IF NOT EXISTS verified_name TEXT,
    ADD COLUMN IF NOT EXISTS nostr_display_name TEXT,
    ADD COLUMN IF NOT EXISTS nostr_display_name_updated_at TIMESTAMPTZ;

DO $$
BEGIN
    ALTER TABLE public.lawyer_profiles
        ADD CONSTRAINT lawyer_profiles_nostr_display_name_len
        CHECK (nostr_display_name IS NULL OR char_length(nostr_display_name) <= 100);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Backfill: the verified name of an already approved lawyer, from the latest approved submission.
INSERT INTO public.lawyer_profiles (user_id, verified_name)
SELECT s.lawyer_id, btrim(s.full_name)
  FROM (SELECT DISTINCT ON (lawyer_id) lawyer_id, full_name
          FROM public.affidavit_screening_submissions
         WHERE status = 'approved' AND btrim(full_name) <> ''
         ORDER BY lawyer_id, updated_at DESC, id DESC) s
  JOIN public.lawyer_approval_requests lar
    ON lar.user_id = s.lawyer_id AND lar.approval_status = 'approved'
  JOIN public.users u ON u.id = s.lawyer_id AND u.role = 'lawyer'
ON CONFLICT (user_id) DO UPDATE
   SET verified_name = EXCLUDED.verified_name
 WHERE public.lawyer_profiles.verified_name IS NULL;
