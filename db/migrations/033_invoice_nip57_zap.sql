-- NIP-57 zap-receipt verification tier for Lightning payments.
--
-- Some lawyer wallets (e.g. Wallet of Satoshi) support neither LUD-21 `verify` nor NWC,
-- so payments to them fall all the way to the manual preimage-paste/screenshot tier
-- (see 032_lawyer_nwc_connection.sql's `direct_verification_method`). Many of those same
-- wallets DO support NIP-57 zaps: the wallet's own LNURL-pay backend accepts a signed
-- zap request (kind 9734) on the invoice callback and, on settlement, publishes a signed
-- kind 9735 zap receipt to the requested relays. Since MIL - Online already stores every
-- lawyer's Nostr pubkey (`users.npub`), this needs no extra lawyer setup — unlike NWC,
-- which requires the lawyer to paste a connection string.
--
-- `nip57_zapper_pubkey` records the wallet's advertised `nostrPubkey` (from the LNURL
-- metadata step, captured at invoice-creation time) so `check_payment` can later verify
-- the zap receipt's signer without re-fetching LNURL metadata. The tier itself is
-- discriminated via the existing `direct_verification_method = 'nip57_zap'` (same column
-- already used for `'nwc'` / `'nwc_offer_match'`), and the existing `lawyer_payment_hash`
-- column holds the BOLT11's payment_hash for the receipt-to-invoice match — no other new
-- columns needed.
--
-- Idempotent: safe to re-run.

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS nip57_zapper_pubkey text;
