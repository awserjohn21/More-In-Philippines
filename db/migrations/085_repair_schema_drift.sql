-- Repairs schema drift between what db/migrations declares and what databases actually have.
--
-- Found 2026-10-05 by comparing the test server's schema, a dev database and webrtc/db/dump.sql
-- against the migrations (webrtc/scripts/check-migrations.sh now runs that comparison on every
-- PR). Mirrored in webrtc/db/dump.sql.
--
-- Numbered 085, not 082: 082-084 were already claimed on another branch, and deploy-migrate.sh
-- runs files in version order, so this runs AFTER them. Every repair therefore checks first that
-- its table/column still exists (a cleanup in 082-084 may have dropped or renamed it) and that
-- the repair is still needed. It is a no-op wherever the database is already right, and safe to
-- re-run.
--
--   A. notifications_pkey (053). 053 creates `notifications` with `CREATE TABLE IF NOT EXISTS`,
--      but dump.sql mirrored the table without its primary key. Any database that got the table
--      from dump.sql first -- CI, and the test server -- kept the keyless copy, and 053 was a
--      no-op there. Without it nothing stops duplicate ids, and lookups by id scan the table.
--   B. idx_support_tickets_github_outbox (045) and idx_support_tickets_target_repo (047). The test
--      server's deploy_migrations was seeded by hand as if 045 and 047 had run; these indexes say
--      otherwise. They back the GitHub outbox worker's poll and the per-repo ticket filter.
--   C. booking_reschedule_requests.id and refund_requests.id (063). 063 makes them BIGSERIAL, and
--      the servers have that, but dump.sql mirrored them as identity columns, so every database
--      built from dump.sql (CI, fresh dev setups) got a different column. Converted to BIGSERIAL
--      where still identity, keeping the next id above every existing row.

-- A. to_regclass, never a '...'::regclass literal: a literal is resolved while the statement is
-- planned, so it errors on a missing table before any IF can step around it.
DO $$
BEGIN
  IF to_regclass('public.notifications') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conrelid = to_regclass('public.notifications') AND contype = 'p'
    ) THEN
      ALTER TABLE public.notifications ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);
    END IF;
  END IF;
END $$;

-- B. Each index only if the columns it covers still exist.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'support_tickets'
                AND column_name = 'github_next_attempt_at')
     AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'support_tickets'
                    AND column_name = 'github_delivery_status') THEN
    CREATE INDEX IF NOT EXISTS idx_support_tickets_github_outbox
      ON public.support_tickets (github_next_attempt_at)
      WHERE github_delivery_status IN ('pending', 'failed');
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'support_tickets'
                AND column_name = 'target_repo') THEN
    CREATE INDEX IF NOT EXISTS idx_support_tickets_target_repo
      ON public.support_tickets (target_repo);
  END IF;
END $$;

-- C. DROP IDENTITY also drops the identity's own sequence, which frees the name for the
-- BIGSERIAL-style sequence created in its place.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['booking_reschedule_requests', 'refund_requests'] LOOP
    IF EXISTS (
      SELECT 1 FROM pg_attribute
       WHERE attrelid = to_regclass(format('public.%I', t)) AND attname = 'id' AND attidentity <> ''
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN id DROP IDENTITY', t);
      EXECUTE format('CREATE SEQUENCE public.%I OWNED BY public.%I.id', t || '_id_seq', t);
      EXECUTE format('SELECT setval(%L, COALESCE((SELECT max(id) FROM public.%I), 0) + 1, false)',
                     format('public.%I', t || '_id_seq'), t);
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN id SET DEFAULT nextval(%L::regclass)',
                     t, format('public.%I', t || '_id_seq'));
    END IF;
  END LOOP;
END $$;
