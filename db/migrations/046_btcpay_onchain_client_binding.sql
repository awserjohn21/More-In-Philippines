-- Binds an on-chain payment to the client who requested it.
--
-- btcpay_onchain_payments previously had no client_id at all: any caller who knew (or
-- guessed) a lawyer's user id could list the lawyer's most recent on-chain payments
-- (address, amount, txid) via GET /user-onchain-payments, regardless of who actually
-- made them. Scoping that endpoint by client_id closes both the missing-auth gap and
-- the underlying cross-client information leak in one change.
--
-- Nullable: existing rows predate this column and have no known owner. They remain
-- visible only to lawyer-facing tooling, never client-scoped lookups.
--
-- Idempotent: safe to re-run.

ALTER TABLE public.btcpay_onchain_payments
    ADD COLUMN IF NOT EXISTS client_id BIGINT;
