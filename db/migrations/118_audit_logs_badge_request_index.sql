-- A lawyer's latest badge-request event: the Host's Lawyer onboarding list
-- (GET /api/host/lawyers) looks it up for every row it orders, because a pending badge
-- request puts that lawyer at the top of every page. Until now audit_logs had only
-- category / severity / occurred_at indexes, so each lookup read every badge event on the
-- platform. The predicate and expression match that lookup exactly, or the planner can't
-- use the index.
--
-- Idempotent; no BEGIN/COMMIT. Plain CREATE INDEX: CI forbids CONCURRENTLY, and the
-- partial index covers only badge-request rows, so the brief write lock is harmless.

CREATE INDEX IF NOT EXISTS idx_audit_logs_badge_request_npub
    ON public.audit_logs ((details ->> 'lawyer_npub'), occurred_at DESC)
    WHERE category = 'badge'
      AND event_type IN ('badge.requested', 'badge.request_approved', 'badge.request_rejected');
