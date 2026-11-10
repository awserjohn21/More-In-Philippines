# XBTPay: clients paying lawyers through the lawyer's own store

Clients can pay a consultation through the lawyer's store on the platform's XBTPay server,
on-chain or over Lightning. The money goes straight to the lawyer, into their own wallet or
their own Lightning node: MoreInLaw never holds it, and nothing in MoreInLaw can spend it. This sits next to the other on-chain option, paying the
lawyer's static Bitcoin address (`ONCHAIN_PAYMENT_MODE`, migrations 125 and 127).

XBTPay is BTCPay Server patched for the BLAKE2b chain (XBT). Upstream:
<https://github.com/connorslab/paperclip-btcpay-xbt>. It only **receives**: it cannot send,
refund or pay out, so refunds are handled outside it.

A store's Lightning payments land on whichever node the store is connected to. So each lawyer
who wants Lightning connects **their own** Lightning Fork node
(<https://github.com/paulscode/lightning-fork>, LND for the BLAKE2b chain). XBTPay's built-in
Lightning gateway is the operator's node: using it would make the platform hold lawyers'
money, so it is never used for lawyers' stores.

## For lawyers: connecting a store

1. Sign in to the platform's XBTPay with the account the operator created for you.
2. **Create a store.**
3. **Wallet → Set up a wallet → Create a new wallet**, in XBTPay's own page. Write down the
   recovery words it shows, once, and keep them safe. XBTPay keeps only a watch-only copy:
   **if the words are lost, so is the money**, and nobody can recover it.
4. **Integrations → XBTPay**: turn **on-chain on**. Leave Lightning off unless you connect
   your own node (see "Lightning (optional)" below).
5. **Store Settings → General**: copy the **Store ID**.
6. **Account → Manage Account → API Keys → Generate key**, for this store only, with exactly:
   - Create invoice (`btcpay.store.cancreateinvoice`)
   - View invoices (`btcpay.store.canviewinvoices`)
   - View store settings (`btcpay.store.canviewstoresettings`)

   Copy the key; it is shown once.
7. In MoreInLaw, **Profile → Wallet**: paste the store ID and key, then save. The check that
   runs on save refuses a key with any other permission, and refuses a store with neither
   on-chain nor Lightning turned on.

### Lightning (optional)

A store can take Lightning as well as on-chain, or Lightning alone. The API key needs no extra
permission.

1. Install **Lightning Fork** on your own machine (it is in the Umbrel and StartOS app stores)
   and let it sync.
2. Run XBTPay's `scripts/lnd-connection.sh` (in the XBTPay repository) against your node. It
   checks the node is a synced BLAKE2b node (feature bit 512) and creates an **invoice-only**
   macaroon (`info:read`, `invoices:read`, `invoices:write`): it can create and read
   invoices, and cannot pay, open channels or move funds.
3. Paste the connection string it prints into your store's **Lightning** settings in XBTPay,
   and turn Lightning on under **Integrations → XBTPay**.
4. You need **inbound liquidity** (a channel with funds on the other side) to receive.

Never pick XBTPay's internal node or built-in gateway for your store: that node belongs to the
operator, not to you. MoreInLaw never sees your macaroon; it stays between your node and XBTPay.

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

A Lightning payment has no Processing step: the invoice goes from New straight to Settled.

One invoice offers every method the store has on at that moment. The payment screen gets the
on-chain address (`address`, `bip21`) and the Lightning invoice (`bolt11`, `lightning_uri`);
whichever the store doesn't offer is `null`. If the lawyer's node can't produce a Lightning
invoice, the payment is still created with on-chain only. Once paid, `paid_via` says
`onchain` or `lightning`, and for Lightning the recorded `txid` is the payment hash.

An invoice lasts 24 hours, matching the slot hold. A payment that arrives after it expires is
not matched to the booking; the lawyer and client settle it between them. BTCPay gives the
Lightning invoice (BOLT11) the same expiry as the invoice it belongs to, so both ways to pay
lapse together; this is XBTPay's behaviour, not ours, and is still to be confirmed on a live
server.

The check on save (`POST /probe-btcpay`) answers `{reachable, onchain, lightning}` so the
Wallet page can show what the store takes.

## Security review (2026-11)

Our integration:

- **Least privilege.** The key must hold exactly the three permissions above, unscoped or
  scoped to the lawyer's own store. Anything else, including `unrestricted`, server, user,
  wallet, signing, payout and store-management permissions, or a permission scoped to another
  store, is refused. It is an allowlist, so permissions added in later versions are refused
  too. A leaked key can create and read that store's invoices, nothing more.
- **Right chain only.** Invoices are created for `XBT-CHAIN` and `XBT-LN` in `XBTSATS`, and
  the check on save requires the store to have at least one of them enabled
  (`XBTPAY_NO_PAYMENT_METHOD` otherwise). There is no fallback to `BTC-CHAIN` or `BTC-LN`.
- **Lightning stays with the lawyer.** Payments land on the lawyer's own node. The macaroon
  XBTPay holds is invoice-only, so even XBTPay can't spend from that node, and MoreInLaw
  never sees the macaroon or holds Lightning funds.
- **One server.** Lawyers can't point the paywall at another server: the address is the
  operator's `XBTPAY_URL`.
- **Keys at rest** are stored encrypted (`encrypt.rs`) and never logged or returned.
- **Paid is XBTPay's answer**, read server to server; the client's browser can't mark a
  payment paid.
- **No custody.** The paywall only creates and reads invoices, on-chain and Lightning alike;
  it holds no keys that can spend, and the custodial forwarders no longer run.

XBTPay itself, from its own review (`docs/REVIEW.md` upstream):

- Beta and **not independently audited**. Use small amounts while evaluating.
- A paid on-chain checkout settling after one confirmation was verified upstream; an induced
  reorg test was not.
- Creating a Lightning invoice through a Lightning Fork node was verified upstream;
  **receiving** a Lightning payment was not. Our Lightning support is covered by automated
  tests only: no real Lightning payment has been made through it yet.
- Mainnet is the supported deployment target; pruned-node recovery is not validated.

Before relying on it: run one small real on-chain payment through a test store and confirm it
reaches the lawyer's wallet; pay one small Lightning invoice to a test store's own node and
confirm it turns Settled, that the BOLT11 expiry matches the invoice's, and that the
invoice-only macaroon refuses to pay or show a balance; and confirm on the live server that `/api/v1/api-keys/current`
reports the three permissions with the names above.
