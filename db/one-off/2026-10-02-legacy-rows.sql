-- ONE-OFF, hand-run against the SHARED LAN dev database only. NOT a migration: it lives outside db/migrations/ so
-- deploy-migrate.sh never applies it, and its row ids mean nothing on any other database.
--
-- Why: migration 085 can only turn probono_requests.client_id / case_documents.matter_id into real NOT NULLs once
-- the pre-matters legacy rows are gone. The owner decided (2026-10-02) they are all test data:
--   probono_requests 4, 5, 6  -> keep, backfill the client they came from (108, 108, 116)
--   probono_requests 1, 2, 3  -> delete (no way to tell who asked)
--   case_documents with no matter (20 rows, test data) -> delete
--
-- Every removed row is first archived to a CSV under /tmp, so the deletion is reversible by hand.
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/one-off/2026-10-02-legacy-rows.sql
-- Run it BEFORE 085 is applied (or, if 085 already ran, re-run 085 afterwards to promote its stopgap CHECKs).

\echo -- archiving
\copy (SELECT * FROM public.probono_requests WHERE id IN (1, 2, 3)) TO '/tmp/legacy_probono_requests_1_3.csv' CSV HEADER
\copy (SELECT * FROM public.case_documents WHERE matter_id IS NULL) TO '/tmp/legacy_case_documents_no_matter.csv' CSV HEADER

BEGIN;

-- Backfill only rows that are still unowned AND are the rows we looked at; anything else is left for a human.
UPDATE public.probono_requests SET client_id = 108 WHERE id IN (4, 5) AND client_id IS NULL;
UPDATE public.probono_requests SET client_id = 116 WHERE id = 6 AND client_id IS NULL;

DELETE FROM public.probono_requests WHERE id IN (1, 2, 3) AND client_id IS NULL;
DELETE FROM public.case_documents WHERE matter_id IS NULL;

-- Report what is left; all three must read 0 for 085 to apply a real NOT NULL.
SELECT 'probono_requests without client' AS leftover, count(*) FROM public.probono_requests WHERE client_id IS NULL
UNION ALL SELECT 'case_documents without matter', count(*) FROM public.case_documents WHERE matter_id IS NULL
UNION ALL SELECT 'referrals without matter', count(*) FROM public.referrals WHERE matter_id IS NULL;

COMMIT;
