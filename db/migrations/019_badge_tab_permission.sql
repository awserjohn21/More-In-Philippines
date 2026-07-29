-- Adds the 'badge' tab_key to the dashboard tab-visibility matrix, so Super Admin,
-- Tech Admin, and Paralegal can each see their own badge from the shared dashboard
-- shell (mirrors the /badge route + Profile Badge tab already shipped for
-- client/lawyer). This is UI-visibility only -- GET /api/account/badge is
-- self-scoped by JWT (claims.sub), never gated by this matrix.
-- Run this against the live database before rebuilding the Rust backend.
-- Idempotent: safe to run on an existing auto_db.

INSERT INTO public.persona_tab_permissions (role, tab_key, enabled) VALUES
  ('super_admin', 'badge', true),
  ('tech_admin', 'badge', true),
  ('paralegal', 'badge', true)
ON CONFLICT (role, tab_key) DO NOTHING;
