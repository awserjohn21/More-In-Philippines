-- Server Logs filtered by category, newest first (GET /api/audit_logs?category=...). Most rows
-- are `auth`, so with only the one-column category and occurred_at indexes, a rare category
-- either walked the date index past every other row or fetched the whole category and sorted
-- it. This index reads one page directly. The handler sends a plain `category = $1` (not
-- `$1 IS NULL OR category = $1`) so that generic plans can use it too.
--
-- Additive: idx_audit_logs_category is now redundant but stays until a later migration drops it.
-- Idempotent; no BEGIN/COMMIT. Plain CREATE INDEX: CI forbids CONCURRENTLY, and log_event is
-- fire-and-forget, so the brief write lock only delays a few audit inserts.

CREATE INDEX IF NOT EXISTS idx_audit_logs_category_occurred_at
    ON public.audit_logs (category, occurred_at DESC);
