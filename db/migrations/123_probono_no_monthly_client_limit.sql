-- A client may redeem several pro bono codes in one month: the limit is now on the lawyer's
-- side (at most 10 unused codes at once, enforced by the paywall handler), not one booking per
-- client per month across all lawyers. The table stays as the usage record.
-- Idempotent: safe to re-run.

ALTER TABLE public.pro_bono_monthly_usage DROP CONSTRAINT IF EXISTS unique_user_month;
