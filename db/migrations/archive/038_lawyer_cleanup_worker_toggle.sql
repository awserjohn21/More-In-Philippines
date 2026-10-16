-- 035_lawyer_cleanup_worker_toggle.sql
--
-- Runtime on/off switch for the automated lawyer-cleanup worker (services::lawyer_cleanup_worker),
-- so Super Admin can enable/disable it from the UI without restarting the backend process.
--
-- AUTO_LAWYER_CLEANUP_ENABLED (env var) remains the deploy-time kill switch: it controls
-- whether the worker loop spawns at all on startup. This table controls whether a spawned
-- loop actually sweeps on any given cycle -- worker_loop() checks it every iteration.
--
-- Defaults to disabled (false), same conservative posture as the env var default, so a fresh
-- deploy/migration never starts auto-deleting accounts without an explicit Super Admin action.
--
-- Singleton row (id is always 1), same pattern as lawyer_cleanup_breaker_episode (034).
--
-- Idempotent: safe to re-run.

CREATE TABLE IF NOT EXISTS public.lawyer_cleanup_worker_config (
    id SMALLINT PRIMARY KEY,
    enabled BOOLEAN NOT NULL DEFAULT false,
    updated_by_user_id INTEGER REFERENCES public.users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT lawyer_cleanup_worker_config_singleton CHECK (id = 1)
);

INSERT INTO public.lawyer_cleanup_worker_config (id, enabled)
VALUES (1, false)
ON CONFLICT (id) DO NOTHING;
