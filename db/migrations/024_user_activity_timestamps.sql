-- 024_user_activity_timestamps.sql
--
-- `users` had no creation or login timestamp, so "inactive for N days" was not computable.
-- Adds both, and backfills from the only pre-existing proxies:
--   created_at    <- MIN(affidavit_screening_submissions.created_at) per lawyer
--   last_login_at <- refresh_tokens.created_at (refresh_tokens_unique UNIQUE(user_id) means
--                    at most one row per user, so it is effectively "last login")
-- Rows with no proxy keep created_at = NOW(), which makes them ineligible for inactivity
-- cleanup until N days from this migration -- fail-safe, never fail-open.
-- Idempotent: safe to re-run.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS created_at    TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP WITH TIME ZONE;

-- Backfill in one transaction: either both proxies land or neither does (§6.2).
BEGIN;

UPDATE public.users u
   SET created_at = s.first_seen
  FROM (SELECT lawyer_id, MIN(created_at) AS first_seen
          FROM public.affidavit_screening_submissions
         GROUP BY lawyer_id) s
 WHERE s.lawyer_id = u.id
   AND s.first_seen < u.created_at;

UPDATE public.users u
   SET last_login_at = r.created_at
  FROM public.refresh_tokens r
 WHERE r.user_id = u.id
   AND u.last_login_at IS NULL;

COMMIT;

CREATE INDEX IF NOT EXISTS idx_users_lawyer_cleanup_scan
  ON public.users (is_lawyer, approval_status, GREATEST(created_at, COALESCE(last_login_at, created_at)));

-- New dashboard tab. Super Admin only: this is a destructive tool, and unlike
-- /superadmin/lawyers it is NOT widened to paralegal.
INSERT INTO public.persona_tab_permissions (role, tab_key, enabled) VALUES
  ('super_admin', 'lawyer_cleanup', true),
  ('tech_admin',  'lawyer_cleanup', false),
  ('paralegal',   'lawyer_cleanup', false)
ON CONFLICT (role, tab_key) DO NOTHING;