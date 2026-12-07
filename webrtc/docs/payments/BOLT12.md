# Lightning offers (BOLT12): clients pay the lawyer's own node

A client can pay a consultation over Lightning straight to the lawyer's own Lightning Fork
node, using the lawyer's reusable BOLT12 offer (`lno1…`). MoreInLaw never holds the money and
its node key cannot spend. XBTPay is on-chain only (see [../XBTPAY.md](../XBTPAY.md)).

## How it works

1. **The lawyer saves an offer.** In Profile → Wallet, the lawyer pastes the reusable offer from
   their Lightning Fork dashboard (Receive, then Reusable offer, then the copy button). Test
   offer, and Save when the offer changed, call `POST /probe-bolt12-offer`: MoreInLaw's node
   decodes the offer and fetches a 1-sat test invoice from the lawyer's node. An offer that is
   invalid (`BOLT12_INVALID_OFFER`), for another chain (`BOLT12_WRONG_CHAIN`) or for a fixed
   amount (`BOLT12_FIXED_AMOUNT`) is refused; a node that doesn't answer is saved with a
   warning. The offer is stored in `lawyer_payment_methods.bolt12_offer`.
2. **The client picks Lightning offer.** `GET /onchain-options/{lawyer}` reports `bolt12: true`
   when the lawyer has an offer and this server has a node. `POST /generate-onchain-payment`
   with `method: "bolt12"` asks MoreInLaw's node for an invoice (`lni1…`) at the consultation fee
   (`/v2/offers/fetchinvoice`). The paywall checks the invoice is signed and for the exact fee,
   then stores it in a `btcpay_onchain_payments` row with its `payment_hash` (migration 144).
3. **The client pays the lawyer directly** from a Lightning Fork wallet that pays `lni1`
   invoices. The money goes to the lawyer's node; MoreInLaw's node only fetched the invoice.
4. **The client pastes the receipt**, the preimage the wallet shows as "Proof of payment".
5. **The paywall checks it.** `POST /submit-bolt12-receipt` accepts the receipt only from the
   payment's own client and only if `sha256(preimage) == payment_hash`. It then marks the row
   paid (`paid_via = 'lightning'`, `txid` = the payment hash) and the booking goes through the
   same path as an XBTPay payment. A wrong receipt answers `BOLT12_RECEIPT_MISMATCH` and books
   nothing.

The client can only produce the preimage by paying: the lawyer's node releases it when the
payment arrives. The unique index on `payment_hash` stops one receipt paying for two rows.

## Setting up MoreInLaw's node

MoreInLaw needs one Lightning Fork node it controls, reachable from the paywall over REST.

Bake a key that can read but never spend:

```bash
lncli bakemacaroon --save_to moreinlaw-offers.macaroon offchain:read invoices:read
```

`offchain:read` covers fetching an invoice from an offer; `invoices:read` covers decoding it.
Never give the paywall `admin.macaroon` or any key with `offchain:write`: nothing in the
paywall pays, and a key that can is a key that can drain the node.

Set on the paywall. The URL and the macaroon go together: one without the other fails startup.
The certificate is only needed when the node uses its own self-signed one:

```bash
LN_NODE_REST_URL=https://node.example:8080
LN_NODE_MACAROON_PATH=/run/secrets/moreinlaw-offers.macaroon
LN_NODE_TLS_CERT_PATH=/run/secrets/lnd-tls.cert   # the node's self-signed tls.cert
```

Unset means Lightning offers are off: the card is crossed out for clients and the Wallet's
Test offer answers `BOLT12_OFF`.

On a deployed server, put the key and certificate in `secrets/ln-node/` next to `docker-compose.deploy.yaml` (the paywall reads them at `/run/secrets/ln-node/`), then set the three settings above in `.env.deploy` and restart the paywall.

## Known issue: invoices time out when the node has several peers

In Lightning Fork (checked on release .24.4) `fetchinvoice` can time out when the fetching node
has more than one channel peer. The lawyer's node issues the invoice, but the reply is sent
along a reply path built through an arbitrary channel peer, which the lawyer's node may not
reach, so it never arrives. A report with the root cause and a proposed fix is drafted for
upstream but not yet filed.

**Workaround:** MoreInLaw's node only keeps channel peers the lawyers can reach. For now it has
exactly one well-connected peer. A timeout shows the client "The lawyer's node didn't answer.
Try another way to pay, or try again later." and the slot hold is released.

## What clients need

A Lightning Fork wallet that can pay an `lni1` invoice and shows the preimage after paying
("Proof of payment", 64 hex characters). The Lightning Fork dashboard does both (Send). A
wallet that only pays BOLT11 invoices cannot pay this. No link scheme opens `lni1` in a wallet
yet, so the pay screen has no "Open in wallet" button.

## Refunds

Unchanged: refunds go from the lawyer to the client. MoreInLaw never held the payment, so it
cannot send it back. A cancelled Lightning offer booking follows the XBTPay Lightning refund
rail in [../XBTPAY.md](../XBTPAY.md#refunds).
