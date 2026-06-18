ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS profile_pic_url TEXT;

ALTER TABLE public.affidavit_screening_submissions
  ADD COLUMN IF NOT EXISTS selfie_key TEXT;
