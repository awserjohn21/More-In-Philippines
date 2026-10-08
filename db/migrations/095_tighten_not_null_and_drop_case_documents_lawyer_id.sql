-- Contract, part 2 of 4: the columns new-db-design.md says are NOT NULL, and the redundant case_documents.lawyer_id.
--
-- Three columns were left nullable only because rows written before matters/clients were recorded had no value:
--   probono_requests.client_id   who asked (076 added it; the oldest rows predate it)
--   case_documents.matter_id     the case a document belongs to (076; ownership used to be `lawyer_id` alone)
--   referrals.matter_id          the case being referred (076 backfilled it from the booking, and 084 dropped booking_id)
-- Every writer in this release supplies all three (referrals.rs, the pro-bono INSERT in database_query.rs;
-- nothing inserts into case_documents any more), so the only thing standing in the way is leftover legacy rows.
--
-- THIS MIGRATION NEVER DELETES OR GUESSES DATA. A database that still holds such a row keeps it: the NOT NULL is
-- then applied as a NOT VALID `CHECK (col IS NOT NULL)` (enforced for every new row, ignored for the old ones) and a
-- NOTICE says which table to clean up. Cleaning up is a deliberate act, not a side effect of a deploy: see
-- db/one-off/2026-10-02-legacy-rows.sql, which archives what it removes. Once the rows are gone, replaying this file
-- upgrades the check to a real NOT NULL.
--
-- `case_documents.lawyer_id` is dropped: ownership is `matters.lawyer_id` (get_data reads through the matter, and
-- user deletion removes documents through it), so the column can only drift from the truth, which it did when a
-- referral handed a matter to another lawyer. It is kept while any document has no matter, because for those rows it
-- is the ONLY record of an owner.
--
-- Safe with the previous release's image still serving: none of its code touches case_documents.lawyer_id, and it
-- supplies all three columns on every insert.
--
-- Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

DO $$ BEGIN
  ALTER TABLE public.probono_requests ALTER COLUMN client_id SET NOT NULL;
EXCEPTION WHEN not_null_violation THEN
  RAISE NOTICE 'probono_requests has rows without a client_id: NOT NULL enforced for new rows only (CHECK ... NOT VALID)';
  BEGIN
    ALTER TABLE public.probono_requests
      ADD CONSTRAINT probono_requests_client_id_not_null CHECK (client_id IS NOT NULL) NOT VALID;
  EXCEPTION WHEN duplicate_object THEN NULL; END;
END $$;

DO $$ BEGIN
  ALTER TABLE public.case_documents ALTER COLUMN matter_id SET NOT NULL;
EXCEPTION WHEN not_null_violation THEN
  RAISE NOTICE 'case_documents has rows without a matter_id: NOT NULL enforced for new rows only (CHECK ... NOT VALID)';
  BEGIN
    ALTER TABLE public.case_documents
      ADD CONSTRAINT case_documents_matter_id_not_null CHECK (matter_id IS NOT NULL) NOT VALID;
  EXCEPTION WHEN duplicate_object THEN NULL; END;
END $$;

DO $$ BEGIN
  ALTER TABLE public.referrals ALTER COLUMN matter_id SET NOT NULL;
EXCEPTION WHEN not_null_violation THEN
  RAISE NOTICE 'referrals has rows without a matter_id: NOT NULL enforced for new rows only (CHECK ... NOT VALID)';
  BEGIN
    ALTER TABLE public.referrals
      ADD CONSTRAINT referrals_matter_id_not_null CHECK (matter_id IS NOT NULL) NOT VALID;
  EXCEPTION WHEN duplicate_object THEN NULL; END;
END $$;

-- A replay after the legacy rows are gone: the real NOT NULL supersedes the stopgap checks.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.probono_requests WHERE client_id IS NULL) THEN
    ALTER TABLE public.probono_requests DROP CONSTRAINT IF EXISTS probono_requests_client_id_not_null;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.case_documents WHERE matter_id IS NULL) THEN
    ALTER TABLE public.case_documents DROP CONSTRAINT IF EXISTS case_documents_matter_id_not_null;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.referrals WHERE matter_id IS NULL) THEN
    ALTER TABLE public.referrals DROP CONSTRAINT IF EXISTS referrals_matter_id_not_null;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'case_documents' AND column_name = 'lawyer_id') THEN
    IF EXISTS (SELECT 1 FROM public.case_documents WHERE matter_id IS NULL) THEN
      RAISE NOTICE 'case_documents.lawyer_id kept: some documents have no matter and it is their only owner';
    ELSE
      ALTER TABLE public.case_documents DROP COLUMN lawyer_id;
    END IF;
  END IF;
END $$;
