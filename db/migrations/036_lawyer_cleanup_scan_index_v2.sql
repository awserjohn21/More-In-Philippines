-- 033_lawyer_cleanup_scan_index_v2.sql
--
-- Hardening audit finding #4 (Low): `idx_users_lawyer_cleanup_scan` (migration 024) only
-- covers (is_lawyer, approval_status, GREATEST(...)). Since then, sweep()'s phase-1/phase-2
-- eligibility predicate (services::lawyer_cleanup_worker) grew four role-exclusion columns
-- (is_super_admin, is_tech_admin, is_head_tech_admin, is_paralegal) and previously_approved
-- (migration 032) -- none of which are in the old index, so every sweep did an index scan
-- on the old leading columns followed by a row-filter step for those five. This index adds
-- all five as index conditions.
--
-- Does NOT eliminate every post-index step, and the comment in an earlier revision of this
-- file overclaimed that it did -- verified with EXPLAIN (enable_seqscan off, since the
-- table is currently too small for the planner to pick this index unprompted):
-- `approval_status IN ('pending','rejected')` still shows up as a plain Filter rather than
-- an index condition (it's a 2-value list positioned after several equality columns, not
-- itself an equality), and phase 1's `ORDER BY GREATEST(...) LIMIT` still requires a
-- separate Sort node -- this index does not deliver sorted-for-free output. Still a net
-- improvement over the old index (5 more columns usable as index conditions), just not a
-- complete elimination of post-index-scan work. Not a correctness issue at current table
-- size either way, but worth being precise about as the table grows.
--
-- Replaces (rather than supplements) the old index: a second, narrower index covering a
-- strict prefix of this one would just add write-amplification (every login stamps
-- last_login_at, which both indexes' expression depends on) for no read benefit once this
-- one exists. This also incidentally fixes a latent footgun -- `CREATE INDEX IF NOT EXISTS`
-- only checks the index *name*, so an environment that already created
-- idx_users_lawyer_cleanup_scan under an earlier version of migration 024's definition
-- would silently keep that stale definition forever no matter how many times 024 is
-- re-run. Dropping it by name and creating a distinctly-named replacement sidesteps that.
--
-- CONCURRENTLY on both statements (hardening finding, round 2): `users` is one of the
-- hottest tables in the app -- every login/refresh writes to it (last_login_at), and this
-- index's expression depends on that same column -- so a plain DROP/CREATE INDEX would hold
-- a lock that blocks writes to `users` for the whole build. Not observable at today's table
-- size (the earlier revision's own comment notes this), but CONCURRENTLY costs nothing once
-- the table is large enough for it to matter. Requires each statement to run outside a
-- transaction block -- true here since this file has no explicit BEGIN and the CI/deploy
-- runner applies migrations via `psql -f` per file (autocommit per statement, not
-- single-transaction). CONCURRENTLY also means a failure mid-build leaves an INVALID index
-- rather than rolling back silently -- re-running this file's DROP+CREATE (idempotent) is
-- the recovery path.
--
-- Idempotent: safe to re-run.

DROP INDEX CONCURRENTLY IF EXISTS idx_users_lawyer_cleanup_scan;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_users_lawyer_cleanup_scan_v2
  ON public.users (
    is_lawyer,
    is_super_admin,
    is_tech_admin,
    is_head_tech_admin,
    is_paralegal,
    previously_approved,
    approval_status,
    GREATEST(created_at, COALESCE(last_login_at, created_at))
  );
