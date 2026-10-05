-- ONE-OFF, MANUAL. Deliberately NOT in db/migrations/: the deploy VM auto-applies that folder, and this
-- script is keyed to specific row ids that are only correct for the database it was written against.
--
-- Why: the matters design (076 / Phase 3 contract) wants probono_requests.client_id and
-- case_documents.matter_id to be NOT NULL. These rows can never satisfy that -- they predate any
-- client/matter link and are all dev test data:
--   approval 1,2,3  placeholder documents ('documnet 1' / 'document 2'), lawyer 30, 2026-01-13
--   tickets  1..22  Quill test documents ("Lorem Ipsum", "hello"/"world", "qwerty"), Jul-Oct 2025
-- Nothing references either table (no FKs, no functions), and no S3 objects back rows 1-3.
-- approval 4,5,6 are real uploads and are NOT touched here (see the backfill at the bottom).
--
-- Works before or after 076: the DELETEs go through the names `approval` / `tickets`, which are
-- tables before 076 and auto-updatable views after it.
--
-- Run:  pg_dump -Fc "$DB" > backup_pre_cleanup.dump
--       psql "$DB" -v ON_ERROR_STOP=1 -f db/manual/2026-10-01_delete_unattributable_test_rows.sql

BEGIN;

DO $$
DECLARE n int;
BEGIN
  DELETE FROM public.approval
   WHERE id IN (1, 2, 3)
     AND document1 IN ('documnet 1')          -- the placeholder; real uploads never match
     AND lawyer_id = 30;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 3 THEN
    RAISE EXCEPTION 'expected to delete 3 placeholder approval rows, matched % -- data differs from what was inspected; aborting', n;
  END IF;

  DELETE FROM public.tickets
   WHERE id BETWEEN 1 AND 22
     AND lawyer_id IN (2, 12, 30);
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 22 THEN
    RAISE EXCEPTION 'expected to delete 22 test tickets rows, matched % -- data differs from what was inspected; aborting', n;
  END IF;
END $$;

COMMIT;

-- Afterwards, only the three real pro-bono uploads (approval 4,5,6) remain without a client.
-- Backfill them ONLY where exactly one client has ever booked that lawyer (a heuristic, not proof):
--   run after 076 so probono_requests.client_id exists.
--
-- UPDATE public.probono_requests p
--    SET client_id = x.client_id
--   FROM (SELECT lawyer_id, min(client_id) AS client_id
--           FROM public.lawyer_time_slots
--          WHERE client_id IS NOT NULL
--          GROUP BY lawyer_id
--         HAVING count(DISTINCT client_id) = 1) x
--  WHERE p.lawyer_id = x.lawyer_id AND p.client_id IS NULL;
