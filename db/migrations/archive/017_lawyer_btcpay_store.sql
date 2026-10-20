-- Per-lawyer BTCPay store credentials for direct on-chain payments.
--
-- On-chain booking payments now redirect to the LAWYER's own BTCPay store instead
-- of the platform's shared store. The invoice is created (and funds land) directly
-- on the lawyer's instance, so the platform no longer custodies or forwards on-chain
-- funds. This needs three pieces to drive the BTCPay Greenfield API per lawyer:
--   POST {btcpay_url}/api/v1/stores/{btcpay_store_id}/invoices
--   Authorization: token {api_key}
--
-- btcpay_url and btcpay_store_id are non-secret and stored plainly. The API key is a
-- bearer secret, so it is stored ENCRYPTED at rest with AES-256-GCM in a single BYTEA
-- column laid out as `nonce(12 bytes) || ciphertext(+GCM tag)`. The only secret is the
-- encryption key (CHAT_ENCRYPTION_KEY, in the environment, never in the DB), reusing
-- the same scheme as chat content (see src-rust/src/components/services/message_crypto.rs).
-- The 12-byte nonce is NOT secret — it just must be unique per encryption. The key is
-- never returned to the frontend; get_user_info only exposes a `btcpay_configured` bool.
--
-- The legacy `onchain_address` column is now DORMANT (was the custodial-forwarding
-- destination). Left in place intentionally; a later cleanup migration can drop it
-- once all forwarding code paths are removed.
--
-- Idempotent: safe to re-run.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS btcpay_url        text,
  ADD COLUMN IF NOT EXISTS btcpay_store_id   text,
  ADD COLUMN IF NOT EXISTS btcpay_api_key_enc bytea;
