-- Dual-repo ticket routing (issue: maintainer/host GitHub split). Since the Tech Admin
-- board's removal (045 / issue #272), every ticket filed to one GitHub repo configured via
-- HOST_GITHUB_TOKEN/HOST_GITHUB_REPO_URL. That collapsed two distinct destinations into one:
-- backend/codebase/security bugs need to reach the MIL - Online maintainers' own repo, while
-- operational issues specific to one deployment (DB down, payments failing) need to go to
-- that deployment's own ("Host") repo, which the Host configures via their dashboard rather
-- than the maintainers hardcoding it per deployment.
--
-- Two independent pieces:
--   A. `support_tickets.target_repo` -- which repo a ticket routes to ("maintainer" | "host").
--   B. `host_github_config` -- the new, singleton, dashboard-editable table holding the
--      Host's own repo URL + an encrypted API token (see `services::host_github_config_cache`).
--
-- Mirrored verbatim (minus this header) at the end of webrtc/db/dump.sql, which is what
-- fresh containers load. Idempotent: safe to run repeatedly.

-- ---------------------------------------------------------------------------
-- A. support_tickets.target_repo
-- ---------------------------------------------------------------------------

-- NOT NULL DEFAULT 'maintainer' is itself the backfill: every pre-existing row (delivered,
-- pending, failed, abandoned, skipped alike) becomes 'maintainer' on ADD COLUMN, matching
-- today's de facto single-repo behavior. No separate UPDATE needed.
ALTER TABLE public.support_tickets
  ADD COLUMN IF NOT EXISTS target_repo VARCHAR(20) NOT NULL DEFAULT 'maintainer';

DO $$ BEGIN
  ALTER TABLE public.support_tickets
    ADD CONSTRAINT support_tickets_target_repo_check
      CHECK (target_repo IN ('maintainer', 'host'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_support_tickets_target_repo
  ON public.support_tickets (target_repo);

-- ---------------------------------------------------------------------------
-- B. host_github_config -- singleton, dashboard-editable Host GitHub integration config.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.host_github_config (
    id SMALLINT PRIMARY KEY DEFAULT 1,
    repo_url TEXT,
    api_token_enc BYTEA,
    updated_by_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT host_github_config_singleton CHECK (id = 1)
);

-- Seed the singleton row so the cache/GET handler never has to special-case "table empty".
INSERT INTO public.host_github_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;