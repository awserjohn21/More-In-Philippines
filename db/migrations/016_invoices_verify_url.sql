-- Direct (non-custodial) Lightning payments: stores the LUD-21 `verify` URL of the
-- lawyer's own LNURL invoice so the paywall can confirm settlement without holding funds.
--
-- When verify_url IS NOT NULL the invoice is DIRECT: the client paid a BOLT11 minted by
-- the lawyer's wallet, confirmation is by polling this URL, and the row is never forwarded.
-- When verify_url IS NULL the invoice is the custodial BTCPay fallback (mint + forward),
-- i.e. the pre-existing behavior.
--
-- Idempotent: safe to run on an existing auto_db.

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS verify_url TEXT;
