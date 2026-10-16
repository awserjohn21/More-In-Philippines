-- 034_lawyer_cleanup_breaker_episode.sql
--
-- Hardening finding #4, round 2: the inactive-lawyer cleanup worker's circuit breaker
-- (services::lawyer_cleanup_worker) caps cumulative deletions across a backlog-drain
-- episode (consecutive 5s sweeps each removing a full BATCH_LIMIT batch) at 20% of the
-- eligible pool as it stood when the episode began. That cap lived entirely in
-- `worker_loop`'s stack (`BreakerEpisode`), so a worker restart mid-episode -- a panic
-- caught by the supervisor in `start_lawyer_cleanup_worker`, or an ordinary deploy/OOM/pod
-- reschedule -- reset it. The next `worker_loop` invocation started a "new" episode with a
-- fresh baseline computed from whatever the pool looked like *after* the dead episode's
-- partial damage, silently raising the effective cap past what the breaker is supposed to
-- guarantee. This table lets `sweep()` persist and rehydrate that watermark across restarts.
--
-- Also the cross-replica serialization point (round 3): `reserve_breaker_budget` reads,
-- decides, and writes this row inside one transaction via an `INSERT ... ON CONFLICT DO
-- UPDATE` upsert, which Postgres blocks a concurrent replica's own call against until this
-- one commits -- so if this backend is ever scaled to multiple replicas, they converge on
-- one shared baseline and one accurate cumulative count instead of each independently
-- computing and overwriting the other's view.
--
-- Singleton row (id is always 1, enforced below): the worker runs at most one backlog-drain
-- episode at a time.
--
-- Idempotent: safe to re-run.

CREATE TABLE IF NOT EXISTS public.lawyer_cleanup_breaker_episode (
    id SMALLINT PRIMARY KEY,
    pool_size_at_start BIGINT NOT NULL,
    cumulative_deleted BIGINT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT lawyer_cleanup_breaker_episode_singleton CHECK (id = 1)
);
