-- Contract, part 3 of 4: `users` becomes the identity table new-db-design.md describes.
--
-- Phases 077-079 and 082 moved the role, the lawyer's fee / pro bono limit / wallet settings, and the approval
-- workflow off `users` into `users.role`, `lawyer_profiles`, `lawyer_payment_methods` and
-- `lawyer_approval_requests`, leaving the old columns in place and kept in step by two-way triggers so an older
-- image kept working. This release's code (and the image it rolls back to) reads and writes only the new homes, so
-- the scaffolding goes:
--
--   triggers + functions   trg_users_sync_role, trg_users_sync_lawyer_tables, and the three
--                          *_sync_users triggers on the lawyer tables. Dropped FIRST: they name the columns below.
--   uq_users_lawyer_approved   unique (npub) over approved lawyers; npub is already unique on its own.
--   idx_users_lawyer_cleanup_scan_v2   served the cleanup worker's scan over the old columns; the worker now
--                          reads lawyer_approval_requests (idx_lawyer_approval_requests_status).
--   16 columns             is_lawyer, is_paralegal, is_super_admin;
--                          consultation_fee_sats, probono_annual_limit, onchain_address, btcpay_url,
--                          btcpay_store_id, btcpay_api_key_enc, nwc_connection_enc, bolt12_offer;
--                          approval_status, rejection_feedback, reviewed_at, live_check_photo;
--                          previously_approved.
--                          Their CHECKs (users_approval_status_check, users_probono_annual_limit_check) go with
--                          them. `users_role_check` stays: `role` is now the only record of what an account is.
--
-- Not reversible by a replay of the sync triggers: rolling back to an image from BEFORE 077 needs a restore. The
-- rollback target of this release is the previous one, which already runs on the new homes.
--
-- Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

DROP TRIGGER IF EXISTS trg_users_sync_role                    ON public.users;
DROP TRIGGER IF EXISTS trg_users_sync_lawyer_tables           ON public.users;
DROP TRIGGER IF EXISTS trg_lawyer_profiles_sync_users         ON public.lawyer_profiles;
DROP TRIGGER IF EXISTS trg_lawyer_payment_methods_sync_users  ON public.lawyer_payment_methods;
DROP TRIGGER IF EXISTS trg_lawyer_approval_requests_sync_users ON public.lawyer_approval_requests;

DROP FUNCTION IF EXISTS public.users_sync_role();
DROP FUNCTION IF EXISTS public.users_sync_lawyer_tables();
DROP FUNCTION IF EXISTS public.lawyer_profiles_sync_users();
DROP FUNCTION IF EXISTS public.lawyer_payment_methods_sync_users();
DROP FUNCTION IF EXISTS public.lawyer_approval_requests_sync_users();

DROP INDEX IF EXISTS public.uq_users_lawyer_approved;
DROP INDEX IF EXISTS public.idx_users_lawyer_cleanup_scan_v2;

ALTER TABLE public.users
    DROP COLUMN IF EXISTS is_lawyer,
    DROP COLUMN IF EXISTS is_paralegal,
    DROP COLUMN IF EXISTS is_super_admin,
    DROP COLUMN IF EXISTS consultation_fee_sats,
    DROP COLUMN IF EXISTS probono_annual_limit,
    DROP COLUMN IF EXISTS onchain_address,
    DROP COLUMN IF EXISTS btcpay_url,
    DROP COLUMN IF EXISTS btcpay_store_id,
    DROP COLUMN IF EXISTS btcpay_api_key_enc,
    DROP COLUMN IF EXISTS nwc_connection_enc,
    DROP COLUMN IF EXISTS bolt12_offer,
    DROP COLUMN IF EXISTS approval_status,
    DROP COLUMN IF EXISTS rejection_feedback,
    DROP COLUMN IF EXISTS reviewed_at,
    DROP COLUMN IF EXISTS live_check_photo,
    DROP COLUMN IF EXISTS previously_approved;
