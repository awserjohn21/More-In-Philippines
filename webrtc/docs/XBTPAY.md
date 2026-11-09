# XBTPay: clients paying lawyers on-chain through the lawyer's own store

Clients can pay a consultation on-chain through the lawyer's store on the platform's XBTPay
server. The money goes straight into the lawyer's own wallet: MoreInLaw never holds it, and
nothing in MoreInLaw can spend it. This sits next to the other on-chain option, paying the
lawyer's static Bitcoin address (`ONCHAIN_PAYMENT_MODE`, migrations 125 and 127).

XBTPay is BTCPay Server patched for the BLAKE2b chain (XBT). Upstream:
<https://github.com/connorslab/paperclip-btcpay-xbt>. It only **receives**: it cannot send,
refund or pay out, so refunds are handled outside it.

Lightning through XBTPay is off for now. A store's Lightning lands on whichever node it is
connected to, and the platform's node would make the platform hold lawyers' money.

## For lawyers: connecting a store

1. Sign in to the platform's XBTPay with the account the operator created for you.
2. **Create a store.**
3. **Wallet → Set up a wallet → Create a new wallet**, in XBTPay's own page. Write down the
   recovery words it shows, once, and keep them safe. XBTPay keeps only a watch-only copy:
   **if the words are lost, so is the money**, and nobody can recover it.
4. **Integrations → XBTPay**: turn **on-chain on** and **Lightning off**.
5. **Store Settings → General**: copy the **Store ID**.
6. **Account → Manage Account → API Keys → Generate key**, for this store only, with exactly:
   - Create invoice (`btcpay.store.cancreateinvoice`)
   - View invoices (`btcpay.store.canviewinvoices`)
   - View store settings (`btcpay.store.canviewstoresettings`)

   Copy the key; it is shown once.
7. In MoreInLaw, **Profile → Wallet**: paste the store ID and key, then save. The check that
   runs on save refuses a key with any other permission.

Never generate the wallet through XBTPay's API or through MoreInLaw: the API returns the
recovery words in its response, so whoever runs the call could spend the lawyer's money.

## For operators

- `XBTPAY_URL` (paywall): the server's address, `https://`. When set, every lawyer's store is
  on it, and any store URL a lawyer saved earlier is ignored. Plain `http://` is refused
  unless the host is in `BTCPAY_SSRF_ALLOW_HOSTS`, which is for a LAN test server only.
- The platform's own `PLATFORM_WALLET` and `BTCPAY_*` settings are now optional. They only let
  the paywall read old platform-custodial invoices; the forwarders that used them are retired.
- Publish XBTPay only through an HTTPS reverse proxy; its database, indexer and gateway need
  no published ports (see its README).
- Create lawyers' accounts by invitation, with open registration off, so strangers can't
  create stores on the server.
- Keep backups of XBTPay's configuration. Lawyers' wallets are recoverable only from their
  own recovery words.

## How a payment moves

| XBTPay invoice | Payment screen | Booking |
|---|---|---|
| New | waiting | held |
| Processing (seen, unconfirmed) | confirming | held |
| Settled (confirmed) | paid | booked |
| Expired or Invalid | expired | released |

An invoice lasts 24 hours, matching the slot hold. A payment that arrives after it expires is
not matched to the booking; the lawyer and client settle it between them.

## Security review (2026-11)

Our integration:

- **Least privilege.** The key must hold exactly the three permissions above, unscoped or
  scoped to the lawyer's own store. Anything else, including `unrestricted`, server, user,
  wallet, signing, payout and store-management permissions, or a permission scoped to another
  store, is refused. It is an allowlist, so permissions added in later versions are refused
  too. A leaked key can create and read that store's invoices, nothing more.
- **Right chain only.** Invoices are created for `XBT-CHAIN` in `XBTSATS`, and the check on
  save requires the store to have `XBT-CHAIN` enabled. There is no fallback to `BTC-CHAIN`.
- **One server.** Lawyers can't point the paywall at another server: the address is the
  operator's `XBTPAY_URL`.
- **Keys at rest** are stored encrypted (`encrypt.rs`) and never logged or returned.
- **Paid is XBTPay's answer**, read server to server; the client's browser can't mark a
  payment paid.
- **No custody.** The paywall only creates and reads invoices; it holds no keys that can
  spend, and the custodial forwarders no longer run.

XBTPay itself, from its own review (`docs/REVIEW.md` upstream):

- Beta and **not independently audited**. Use small amounts while evaluating.
- A paid on-chain checkout settling after one confirmation was verified upstream; an induced
  reorg test was not.
- Receiving a Lightning payment through LND is not verified upstream (not used here yet).
- Mainnet is the supported deployment target; pruned-node recovery is not validated.

Before relying on it: run one small real on-chain payment through a test store and confirm it
reaches the lawyer's wallet, and confirm on the live server that `/api/v1/api-keys/current`
reports the three permissions with the names above.
