-- 089_service_status.sql
--
-- Backs the public status page (GET /api/status, /status in the web app):
--   * service_status_samples -- one row per component per probe, written every 60 s by
--     services/status_monitor.rs and pruned past 90 days by the same worker. Daily uptime
--     is computed from these rows at read time, so there is no rollup table to keep in step.
--   * service_incidents -- incidents an operator posts by hand (SQL for now); the page shows
--     the latest ones. `component` is free text matching a sample's component key, or NULL
--     for an incident that affects the whole service.
--
-- Idempotent: safe to run on an existing database.

CREATE TABLE IF NOT EXISTS public.service_status_samples (
    id          bigserial PRIMARY KEY,
    component   text NOT NULL,
    status      text NOT NULL CHECK (status IN ('up', 'degraded', 'down')),
    latency_ms  integer,
    detail      text,
    checked_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_service_status_samples_component_checked_at
    ON public.service_status_samples (component, checked_at DESC);

CREATE TABLE IF NOT EXISTS public.service_incidents (
    id           bigserial PRIMARY KEY,
    title        text NOT NULL,
    body         text NOT NULL DEFAULT '',
    impact       text NOT NULL DEFAULT 'minor' CHECK (impact IN ('minor', 'major', 'critical', 'maintenance')),
    state        text NOT NULL DEFAULT 'investigating'
                 CHECK (state IN ('investigating', 'identified', 'monitoring', 'resolved')),
    component    text,
    started_at   timestamptz NOT NULL DEFAULT now(),
    resolved_at  timestamptz,
    updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_service_incidents_started_at
    ON public.service_incidents (started_at DESC);
