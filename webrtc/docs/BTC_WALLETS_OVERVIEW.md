# Lightning Payment Verification: LUD-21, NIP-57, NWC, and Manual Fallback

## Context

MIL - Online cannot mandate a shared payment backend — lawyers (payees) each bring their own receiving setup, which may range from a self-hosted BTCPay Server down to a bare custodial wallet like Wallet of Satoshi (WoS). Verification capability therefore depends entirely on **what the lawyer's own wallet/server exposes**, not on anything MIL - Online controls. This doc lays out the four practical verification tiers, what each requires, and where the gaps are.

A quick note on BOLT12: base BOLT12 (offers / invoice_request / invoice) does **not** add a new verification primitive — payment proof is still the preimage, same as BOLT11. An experimental "payer proof" extension exists (lightning/bolts PR #1346, implemented in LDK) that lets a verifier reconstruct an invoice's Merkle root without the raw preimage, but it isn't deployed in production consumer wallets. In practice, "BOLT12 support" matters for verification only when it's paired with a backend that also gives you query access to its own ledger — which is exactly what NWC does.

---

## Tier 1: LUD-21 (`verify` endpoint)

**Mechanism:** The payee's LNURL-pay server includes an optional `verify` field in its callback response. A third party can hit that URL later and get back settlement status (and often the preimage) without needing the payer's wallet to do anything.

```
{
  "status": "OK",
  "pr": "lnbc10...",
  "verify": "https://example.com/verify/894e7f7e..."
}
```

**Requirements:**
- The *payee's* LNURL/lightning-address backend must implement LUD-21 — this is a server-side feature, unrelated to what wallet the payer uses.
- MIL - Online needs the verify URL, captured at invoice-generation time.

**Known implementers:**
- **BTCPay Server (v2.3.9+)** — added in PR #7250: *"introducing an optional unauthenticated endpoint named verify that allows external services to verify whether a BOLT11 invoice created via LNURL-pay has been settled."* Confirm the lawyer's instance is on this version or later.
- **Alby / getalby.com addresses** — Alby's `lightning-tools` library treats LUD-21 as first-class (`invoice.verifyPayment()`).
- **Zaprite** — built specifically around LNURL-verify for merchant integrations.
- **LNbits** — depends on the specific backend/extension configuration; don't assume.

**Gap:** Anyone not running one of the above — WoS included — has no verify URL, period.

---

## Tier 2: NIP-57 zap receipts (`kind 9735`)

**Mechanism:** NIP-57 is a Nostr protocol for "zaps" — Lightning payments tied to a Nostr identity via signed events. Critically, the verification work here is done entirely by the **payee's own LNURL-pay backend**, not by anything the payer's wallet does. MIL - Online already stores every lawyer's Nostr identity (`users.npub`, used for profile/auth per the "Why Nostr?" section of the root `CLAUDE.md`), so this tier needs **zero extra lawyer setup** — unlike NWC below, which requires the lawyer to generate and paste a connection string.

The flow, end to end:

1. **Capability check.** When MIL - Online fetches LNURL-pay metadata for the lawyer's wallet (the same request that reveals a LUD-21 `verify` field), a NIP-57-capable wallet additionally advertises:
   ```json
   {
     "callback": "https://walletofsatoshi.com/api/v1/lnurl/pay/callback/...",
     "allowsNostr": true,
     "nostrPubkey": "<hex pubkey the wallet signs receipts with>"
   }
   ```
2. **Zap request (`kind 9734`).** MIL - Online builds and signs a small Nostr event addressed to the lawyer (`p` tag = lawyer's hex pubkey, plus an `amount` tag in msats and a `relays` tag listing where the receipt should be published), then appends it — URL-encoded — as `&nostr=<event>` on the LNURL callback request. The signing key doesn't need to be a real/stable identity: NIP-57 only requires *a* validly signed request event, since MIL - Online only relies on this tier for its receipt guarantee, not any "who zapped" social meaning. Because this is embedded in the callback, the resulting BOLT11's `description_hash` binds it to this specific zap request — the invoice is provably "the one this zap asked for."
3. **Client pays normally.** The BOLT11 returned is a completely ordinary Lightning invoice from the payer's point of view — any wallet can pay it, no special zap support needed on the payer side.
4. **Zap receipt (`kind 9735`).** On settlement, the **wallet's own backend** (WoS's, in this case) signs and publishes a kind 9735 event to the relays named in the zap request. Per NIP-57, this receipt carries:
   - a `description` tag containing the original zap request's JSON (so it's traceable back to step 2),
   - a `bolt11` tag containing the exact invoice that was paid,
   - a `p` tag pointing at the lawyer (the zap's intended recipient),
   - and is signed by the wallet's own key — the same `nostrPubkey` advertised in step 1, not the lawyer's own key and not MIL - Online's signing key from step 2.
5. **Verification.** MIL - Online fetches kind 9735 events tagging the lawyer's pubkey from those relays and, for each candidate, checks: (a) the receipt's signer matches the `nostrPubkey` captured in step 1, (b) the event's signature is valid, and (c) the `bolt11` tag parses to the same cryptographic `payment_hash` as the invoice MIL - Online minted. This is the same **exact-hash match guarantee** LUD-21 `verify` and NWC's `lookup_invoice` both provide — just sourced from a signed, relay-published event instead of an HTTP call or a wallet RPC call.

**Requirements:**
- The payee's LNURL-pay backend must implement NIP-57 (`allowsNostr: true` + `nostrPubkey`) — a server-side feature, same as LUD-21.
- The lawyer needs an `npub` on file — already true for every lawyer in MIL - Online today.
- Requested-relay and read-relay sets must overlap, same relay-consistency caveat that already applies to publishing lawyer Nostr profiles elsewhere in this codebase.

**Known implementers:**
- **Wallet of Satoshi** — confirmed. This is the wallet that motivated adding this tier: WoS supports neither LUD-21 nor NWC (see Tier 4), but it *is* on every independent zap-compatible wallet list, alongside Alby and Stacker News.
- **Alby / getalby.com addresses** — zap-compatible in addition to its LUD-21 support.
- **Stacker News** — zap receipts are core to its tipping mechanic.
- Any other lightning-address backend that advertises `allowsNostr` in its LNURL-pay metadata.

**Trust boundary worth calling out explicitly:** the zap receipt's signature is only as trustworthy as the wallet issuing it. For a custodial, closed-source wallet like WoS, you're trusting that WoS's backend only ever publishes a 9735 on genuine invoice settlement — the standard trust model for every custodial NIP-57 wallet, but categorically different from BTCPay (Tier 1) where MIL - Online's own lawyer controls the whole settlement path end-to-end, or from a self-custodied node. This is the same class of trust MIL - Online already accepts for any custodial wallet's `verify` URL or NWC response; NIP-57 doesn't make it better or worse, just adds another path with the identical trust shape.

**Gap:** Anyone whose wallet doesn't advertise `allowsNostr` at all gets nothing from this tier — same shape of gap as LUD-21, just a different capability flag.

**Implementation gotcha (learned the hard way):** if you're polling relays yourself with `nostr-sdk`, watch out for `Client::connect()`'s default `connection_timeout: None` — its own docs say this makes the client "try to connect to relay without waiting," i.e. it kicks off a background reconnect loop and returns almost immediately, often *before* any relay connection is actually established. A `get_events_of` call right after can silently return zero events even though the receipt is genuinely sitting on the relay, because the fetch raced the WebSocket handshake. Building the client with an explicit `connection_timeout` (e.g. `Options::new().connection_timeout(Some(Duration::from_secs(8)))` + `Client::with_opts`) makes `connect()` actually block per-relay until connected (or that timeout elapses) before you query — worth checking for on any one-shot connect-fetch-disconnect polling pattern, since it fails silently rather than erroring.

---

## Tier 3: NWC (Nostr Wallet Connect / NIP-47)

**Mechanism:** The payee grants MIL - Online a scoped, revocable connection to their own wallet over an encrypted Nostr relay channel. MIL - Online can then directly call:

- `lookup_invoice` — check a specific invoice's status/preimage
- `list_transactions` — pull recent payment history
- `get_balance`, `get_info` — supporting context

This is **read access to the payee's own ledger**, not a passive receipt system. It doesn't matter whether the underlying invoice was BOLT11 or BOLT12 — if the wallet's ledger has it, NWC can return it.

**Requirements:**
- The payee runs (or uses) an NWC-capable wallet service.
- They generate a connection string scoped to read-only methods (`lookup_invoice`, `list_transactions`) — **not** `pay_invoice`, so there's no custody risk to them.
- MIL - Online stores/uses that connection to query invoice status on demand.

**Known implementers:**
- **Alby Hub** — the reference NWC wallet service; see architecture section below.
- **Mutiny Wallet** — native NWC with per-connection approve/deny controls.
- **Coinos** — connectable via NWC as a lighter-weight alternative to full self-hosting.
- **LNbits** — has an NWC extension.
- **Zeus** — gains NWC by connecting to a service like Alby Hub (Zeus itself has no ledger — see below).

### Does Alby Hub support BOLT12? Can it verify BOLT12 payments?

**Yes to both**, with one important nuance.

- Alby Hub is listed as a BOLT12-supporting project on bolt12.org. Community reports confirm receive support: *"Alby Hub v1.18.2 supports BOLT-12 receive"* — with the caveat that BOLT12 only works when Alby Hub is configured with its **LDK backend**, not LND.
- Verification works because Alby Hub **is** the receiving node (or fronts one) and keeps its own transaction database: *"Alby Hub maintains its own database of transactions... The transactions service sits between the LNClient and two possible entry points: the NIP-47 handlers, and our internal API."* Since it already knows every payment that hit it, `lookup_invoice`/`list_transactions` over NWC will surface BOLT12-received payments the same way it surfaces BOLT11 ones.
- This is **NWC-mediated verification, not a BOLT12-native proof.** The distinction matters: it's not that BOLT12 solved verification — it's that Alby Hub's NWC layer solves verification for whatever the node received, BOLT11 or BOLT12 alike.
- Known rough edge: a user on Alby's feature tracker noted there was no way to check all current BOLT12 offer invoices and their related payments per invoice — the GUI/API surface for BOLT12-specific status has some gaps. Test this directly before relying on it for anything automated.

### Architecture note: Zeus vs. Alby Hub vs. BTCPay Server

This is the same "thin client / fat server" split in both ecosystems:

| Role | Nostr/Lightning-personal side | Merchant side |
|---|---|---|
| **Thin client** (no ledger of its own; needs a backend to talk to) | **Zeus** — a remote control that either runs an embedded LND node or connects out to LND/CLN/Eclair/Alby Hub | Any storefront plugin/app calling out to a payment processor |
| **Fat server** (owns the node + ledger, exposes it via an API) | **Alby Hub** — owns/fronts the node, keeps its own transaction DB, exposes it over **NWC** (Nostr relay RPC) | **BTCPay Server** — owns/fronts the node, keeps its own invoice/order DB, exposes it over **Greenfield** (HTTPS API) |

Zeus needing to "connect to" Alby Hub is structurally identical to a storefront needing to "connect to" BTCPay Server: the client has no verification surface of its own — it's borrowing the server's. The protocols differ (NWC/Nostr vs. Greenfield/HTTPS) but the role each piece plays is the same.

**Gap:** No NWC connection = no query access, regardless of what protocol the underlying invoice used.

---

## Tier 4: Manual fallback (preimage paste → screenshot)

**Mechanism:** Nothing cryptographic or automatic. The payee copies the preimage shown in their wallet's payment history and pastes it for manual matching against the invoice's payment hash (SHA256(preimage) == payment_hash). If the wallet doesn't even expose the preimage clearly, it degrades further to a screenshot of the completed payment.

**Requirements:** None on the payee's backend — this is the tier you fall to when nothing else is available.

**Applies to:**
- **Wallet of Satoshi** — no LUD-21, no NWC, no BOLT12. WoS *does* qualify for Tier 2 (NIP-57 zaps, see above), which is why it's no longer the automatic floor case it once was — this manual tier now only applies if the wallet's NIP-57 support is ever unavailable (e.g. the wallet stops advertising `allowsNostr`, or a zap receipt never arrives within the invoice's expiry window).
- **Strike** — historically had no LNURL implementation at all; worth re-confirming current state but assume manual until proven otherwise.
- **Muun** — deprioritized project, minimal LNURL beyond basic send.
- **BlueWallet (LN mode)** — basic LNURL-pay sending only.

**Caveat:** Preimage-paste still requires the lawyer to do something after every payment. It's better than a screenshot (machine-checkable via hash comparison) but it's still manual and still trusts the lawyer to actually do it and do it honestly-ish (a lawyer could paste a fake string, though a wrong preimage fails the hash check trivially, so the failure mode is "didn't bother" more than "successfully lied").

---

## Wallet / service tier list

The tiers below reflect the corrected understanding that "BOLT12 support" alone is not a verification method — Tier 1 requires BOLT12 *plus* a real verification path (node RPC or NWC) behind it. Several entries are backend-dependent rather than a fixed property of the app; this is called out explicitly since it matters for onboarding logic (see below).

### Tier 1: BOLT12 + genuine verification path (node RPC or NWC)

| Wallet/Service | Why it qualifies |
|---|---|
| **Core Lightning (CLN)** | Native BOLT12 offers; direct JSON-RPC (`listinvoices`, `waitinvoice`) gives verification for free — no LNURL layer needed |
| **Phoenix / phoenixd** | BOLT12 offers confirmed; phoenixd exposes an HTTP API with invoice/payment status |
| **Alby Hub (LDK backend)** | Confirmed BOLT12 receive (v1.18.2+, LDK backend only); verification via NWC `lookup_invoice`/`list_transactions` reading its own transaction DB |
| **CoinOS** | Confirmed BOLT12 send/receive; also connectable via NWC — same combo as Alby Hub |
| **LDK Node (as a library)** | BOLT12 support at the library level; verification depends on what the app built on it exposes, but the primitive is there |
| **Zeus, BitBanana, Plasma, Clams, RTL** *(conditional)* | Remote-control UIs for a CLN node — they inherit Tier 1 status only when connected to a CLN backend. Connected to plain LND instead, they drop out of this tier entirely (no BOLT12, no ledger of their own) |
| **Lightspark** *(unconfirmed)* | Listed as BOLT12 offer create/pay capable; likely has an enterprise API for invoice tracking, but no public verify endpoint has been directly confirmed — check before relying on it |

### Tier 2: LUD-21 support (no BOLT12 needed)

| Wallet/Service | Notes |
|---|---|
| **BTCPay Server (v2.3.9+)** | Native `verify` endpoint, confirmed |
| **Alby (getalby.com addresses)** | LUD-21 first-class in Alby's own tooling |
| **Zaprite** | Built specifically around LNURL-verify |
| **LNbits** | Backend/extension-dependent — don't assume |

### Tier 3: NIP-57 zap receipts (no BOLT12 or LUD-21 needed)

| Wallet/Service | Notes |
|---|---|
| **Wallet of Satoshi** | Confirmed `allowsNostr` support — this is what lifts WoS out of the manual-only tier |
| **Alby (getalby.com addresses)** | Zap-compatible in addition to its LUD-21 support above |
| **Stacker News** | Zap receipts are core to its own tipping mechanic |

### Tier 4: NWC only (no BOLT12 receive confirmed)

| Wallet/Service | Notes |
|---|---|
| **Mutiny Wallet** | Native NWC, no BOLT12 confirmed |
| **LNbits** | NWC extension available, separate from its LUD-21 status above |
| **Zeus (LND backend)** | Gains NWC-equivalent access only via a paired service like Alby Hub — Zeus itself still has no independent ledger |

### Tier 5: Manual verification only

| Wallet/Service | Notes |
|---|---|
| **Strike (receive side)** | BOLT12 support is send-only (LNDK in their backend for paying offers); receiving still has no confirmed LNURL/NWC/NIP-57 path |
| **Muun** | Deprioritized, minimal LNURL |
| **BlueWallet (LN mode)** | Basic send-only LNURL |

**Structural note:** several names above (Zeus, BitBanana, Plasma, Clams, RTL) aren't fixed to a single tier — they're thin clients whose tier is entirely determined by what node/service they're connected to. Onboarding logic should ask "what is this connected to," not just "which app does the lawyer use."

---

## Practical onboarding logic

At lawyer intake, determine which tier applies before deciding what your booking/escrow flow requires from them:

1. **Ask what they receive Lightning payments with.**
2. **If BTCPay Server:** confirm version ≥ 2.3.9 → LUD-21 available; also check Greenfield API access, which is a superset of LUD-21 for your own integration purposes.
3. **If the wallet's LNURL-pay metadata advertises `allowsNostr`** (e.g. Wallet of Satoshi, Alby, Stacker News): nothing further to ask — NIP-57 zap verification works automatically as long as the lawyer has an `npub` on file, which every lawyer already does.
4. **If Alby Hub, Mutiny, Coinos, LNbits, or Zeus-connected-to-one-of-these:** request a read-only NWC connection string scoped to `lookup_invoice` + `list_transactions` only.
5. **If Strike, Muun, BlueWallet, or unknown:** fall back to preimage-paste as the working floor, with screenshot as the last resort only.
6. **Re-check periodically** — wallet feature support changes fast (BTCPay only added LUD-21 in 2026; Alby Hub's BOLT12 support is version-gated; a wallet could add or drop `allowsNostr` at any time). Treat any hardcoded capability list as a snapshot, not a permanent fact.
