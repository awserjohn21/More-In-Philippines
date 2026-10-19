-- Per-lawyer Nostr Wallet Connect (NWC / NIP-47) credential + BOLT12 offer, plus a
-- verification-method discriminator on invoices.
--
-- NWC lets a lawyer grant MIL - Online a read-only connection (scoped to `lookup_invoice`
-- / `list_transactions` only) into their own wallet's ledger, so payments can be
-- auto-confirmed even when the lawyer's lud16 wallet doesn't support LUD-21 `verify`.
-- This sits between the existing LUD-21 direct tier and the lawyer's-own-BTCPay
-- fallback tier — it's still fully non-custodial (the client pays the lawyer's own
-- wallet directly), it just adds a way to confirm that payment automatically.
--
-- The connection string (nostr+walletconnect://...) is a bearer secret (it typically
-- carries pay_invoice-capable relay/secret material even when scoped read-only at the
-- app-permission level), so it's stored ENCRYPTED at rest with the same AES-256-GCM
-- `nonce(12 bytes) || ciphertext(+GCM tag)` scheme as `btcpay_api_key_enc`
-- (see 017_lawyer_btcpay_store.sql / src-rust/src/components/services/message_crypto.rs).
--
-- `bolt12_offer` is a reusable, non-secret Lightning offer (`lno1...`) some wallets can
-- publish. It's a supplementary receive rail only — see the invoice.rs handler for why
-- it can't use exact payment_hash matching the way BOLT11 invoices do.
--
-- `direct_verification_method` on `invoices` replaces relying on `verify_url IS NULL`
-- alone as the "needs custodial forwarding / manual-confirm fallback" discriminator:
-- an `nwc_verify` invoice is non-custodial too but has no `verify_url`.
--
-- Idempotent: safe to re-run.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS nwc_connection_enc bytea,
  ADD COLUMN IF NOT EXISTS bolt12_offer       text;

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS direct_verification_method text;
