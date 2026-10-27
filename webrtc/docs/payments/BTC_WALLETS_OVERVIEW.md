# Lightning Payment Verification: LUD-21, NIP-57, NWC, and Manual Fallback

## Context

MoreInLaw - Online cannot mandate a shared payment backend — lawyers (payees) each bring their own receiving setup, which may range from a self-hosted BTCPay Server down to a bare custodial wallet like Wallet of Satoshi (WoS). Verification capability therefore depends entirely on **what the lawyer's own wallet/server exposes**, not on anything MoreInLaw - Online controls. This doc lays out the four practical verification tiers, what each requires, and where the gaps are.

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
- MoreInLaw - Online needs the verify URL, captured at invoice-generation time.

**Known implementers:**
- **BTCPay Server (v2.3.9+)** — added in PR #7250: *"introducing an optional unauthenticated endpoint named verify that allows external services to verify whether a BOLT11 invoice created via LNURL-pay has been settled."* Confirm the lawyer's instance is on this version or later.
- **Alby / getalby.com addresses** — Alby's `lightning-tools` library treats LUD-21 as first-class (`invoice.verifyPayment()`).
- **Zaprite** — built specifically around LNURL-verify for merchant integrations.
- **LNbits** — depends on the specific backend/extension configuration; don't assume.

**Gap:** Anyone not running one of the above — WoS included — has no verify URL, period.

---

## Tier 2: NWC (Nostr Wallet Connect / NIP-47)

**Why NWC still comes before NIP-57:** Both tiers can offer the same exact-hash confirmation guarantee, but NWC remains the more private option. NIP-47 (NWC) requests and responses — kind `23194` (request) and kind `23195` (response) — are NIP-04/NIP-44 **encrypted end-to-end** between MoreInLaw - Online and the lawyer's wallet service; a relay operator or anyone else reading the relay sees only that two pubkeys exchanged an opaque encrypted payload, nothing about the invoice, amount, or payment status. NIP-57's zap **request** (kind `9734`) is now built via `nip57::private_zap_request` (`webrtc/src-rust/paywall/src/services/nip57.rs`, updated after this doc originally shipped) rather than a public zap request: the message content is AES-encrypted into the request's `Anon` tag, and each request is signed by a fresh keypair derived per-request instead of one long-lived platform key — so requests are no longer linkable to each other on a relay. This closes the *content-and-correlation* gap, but does **not** make NIP-57 privacy-equivalent to NWC: the recipient pubkey, requested amount, and relay set are still plaintext tags on both the request and the wallet-signed zap **receipt** (kind `9735`, unaffected by the request-side change — see "Problem A" in `../storage/mil-online-storage-architecture.md`), and both events are still broadcast to whatever public relays are configured (`DEFAULT_RELAYS`) — relay-level privacy is a separate, still-open gap, see "Privacy hardening" below. Since NWC still leaks strictly less, the cascade tries it first and only falls to NIP-57 when the lawyer has no NWC connection configured.

**Mechanism:** The payee grants MoreInLaw - Online a scoped, revocable connection to their own wallet over an encrypted Nostr relay channel. MoreInLaw - Online can then directly call:

- `lookup_invoice` — check a specific invoice's status/preimage
- `list_transactions` — pull recent payment history
- `get_balance`, `get_info` — supporting context

This is **read access to the payee's own ledger**, not a passive receipt system. It doesn't matter whether the underlying invoice was BOLT11 or BOLT12 — if the wallet's ledger has it, NWC can return it.

**Requirements:**
- The payee runs (or uses) an NWC-capable wallet service.
- They generate a connection string scoped to read-only methods (`lookup_invoice`, `list_transactions`) — **not** `pay_invoice`, so there's no custody risk to them.
- MoreInLaw - Online stores/uses that connection to query invoice status on demand.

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

## Tier 3: NIP-57 zap receipts (`kind 9735`)

**Tried only when NWC isn't configured for the lawyer** — see the privacy reasoning at the top of Tier 2 above for why NWC is preferred when both are available.

**Mechanism:** NIP-57 is a Nostr protocol for "zaps" — Lightning payments tied to a Nostr identity via signed events. Critically, the verification work here is done entirely by the **payee's own LNURL-pay backend**, not by anything the payer's wallet does. MoreInLaw - Online already stores every lawyer's Nostr identity (`users.npub`, used for profile/auth per the "Why Nostr?" section of the root `CLAUDE.md`), so this tier needs **zero extra lawyer setup** — unlike NWC below, which requires the lawyer to generate and paste a connection string.

The flow, end to end:

1. **Capability check.** When MoreInLaw - Online fetches LNURL-pay metadata for the lawyer's wallet (the same request that reveals a LUD-21 `verify` field), a NIP-57-capable wallet additionally advertises:
   ```json
   {
     "callback": "https://walletofsatoshi.com/api/v1/lnurl/pay/callback/...",
     "allowsNostr": true,
     "nostrPubkey": "<hex pubkey the wallet signs receipts with>"
   }
   ```
2. **Zap request (`kind 9734`, private).** MoreInLaw - Online builds a **private** zap request addressed to the lawyer (`p` tag = lawyer's hex pubkey, plus an `amount` tag in msats and a `relays` tag listing where the receipt should be published) via `nip57::private_zap_request`, then appends it — URL-encoded — as `&nostr=<event>` on the LNURL callback request. The request's `content` is empty; the actual message is AES-encrypted into an `Anon` tag, and the outer event is signed by a keypair derived fresh per request (from the platform key, the lawyer's pubkey, and the timestamp) rather than one stable platform identity — so a relay observer can't link separate MoreInLaw - Online zaps to each other. NIP-57 only requires *a* validly signed request event either way, since MoreInLaw - Online only relies on this tier for its receipt guarantee, not any "who zapped" social meaning. Because this is embedded in the callback, the resulting BOLT11's `description_hash` binds it to this specific zap request — the invoice is provably "the one this zap asked for." **Before attaching this param, MoreInLaw - Online now also checks that the `npub` MoreInLaw - Online stores for the lawyer matches the wallet's advertised `nostrPubkey` from step 1** (`btcpay.rs::lnurl_request_invoice`) — on a mismatch, the zap param is skipped entirely rather than sent, since some wallets (observed with Alby) reject the *whole* LNURL callback outright when a zap request names an unexpected recipient key, which previously took LUD-21 and NWC down with it for no reason related to either.
3. **Client pays normally.** The BOLT11 returned is a completely ordinary Lightning invoice from the payer's point of view — any wallet can pay it, no special zap support needed on the payer side.
4. **Zap receipt (`kind 9735`).** On settlement, the **wallet's own backend** (WoS's, in this case) signs and publishes a kind 9735 event to the relays named in the zap request. Per NIP-57, this receipt carries:
   - a `description` tag containing the original zap request's JSON (so it's traceable back to step 2),
   - a `bolt11` tag containing the exact invoice that was paid,
   - a `p` tag pointing at the lawyer (the zap's intended recipient),
   - and is signed by the wallet's own key — the same `nostrPubkey` advertised in step 1, not the lawyer's own key and not MoreInLaw - Online's signing key from step 2.
5. **Verification.** MoreInLaw - Online fetches kind 9735 events tagging the lawyer's pubkey from those relays and, for each candidate, checks: (a) the receipt's signer matches the `nostrPubkey` captured in step 1, (b) the event's signature is valid, and (c) the `bolt11` tag parses to the same cryptographic `payment_hash` as the invoice MoreInLaw - Online minted. This is the same **exact-hash match guarantee** LUD-21 `verify` and NWC's `lookup_invoice` both provide — just sourced from a signed, relay-published event instead of an HTTP call or a wallet RPC call.

**Requirements:**
- The payee's LNURL-pay backend must implement NIP-57 (`allowsNostr: true` + `nostrPubkey`) — a server-side feature, same as LUD-21.
- The lawyer needs an `npub` on file — already true for every lawyer in MoreInLaw - Online today.
- Requested-relay and read-relay sets must overlap, same relay-consistency caveat that already applies to publishing lawyer Nostr profiles elsewhere in this codebase.

**Known implementers:**
- **Wallet of Satoshi** — confirmed. This is the wallet that motivated adding this tier: WoS supports neither LUD-21 nor NWC (see Tier 2), but it *is* on every independent zap-compatible wallet list, alongside Alby and Stacker News.
- **Alby / getalby.com addresses** — zap-compatible in addition to its LUD-21 support.
- **Stacker News** — zap receipts are core to its tipping mechanic.
- Any other lightning-address backend that advertises `allowsNostr` in its LNURL-pay metadata.

**Trust boundary worth calling out explicitly:** the zap receipt's signature is only as trustworthy as the wallet issuing it. For a custodial, closed-source wallet like WoS, you're trusting that WoS's backend only ever publishes a 9735 on genuine invoice settlement — the standard trust model for every custodial NIP-57 wallet, but categorically different from BTCPay (Tier 1) where MoreInLaw - Online's own lawyer controls the whole settlement path end-to-end, or from a self-custodied node. This is the same class of trust MoreInLaw - Online already accepts for any custodial wallet's `verify` URL or NWC response; NIP-57 doesn't make it better or worse, just adds another path with the identical trust shape.

**Gap:** Anyone whose wallet doesn't advertise `allowsNostr` at all gets nothing from this tier — same shape of gap as LUD-21, just a different capability flag. Relatedly: anyone whose MoreInLaw - Online `npub` doesn't match their wallet's advertised `nostrPubkey` also gets nothing from this tier (falls through to BTCPay/manual instead) — this is expected today, since the two identities aren't cross-verified at signup and can legitimately differ (e.g. Alby lets a user configure/auto-generate a separate Nostr key just for zap-receipt signing, independent of whatever `npub` they log into other apps with).

**Implementation gotcha (learned the hard way):** if you're polling relays yourself with `nostr-sdk`, watch out for `Client::connect()`'s default `connection_timeout: None` — its own docs say this makes the client "try to connect to relay without waiting," i.e. it kicks off a background reconnect loop and returns almost immediately, often *before* any relay connection is actually established. A `get_events_of` call right after can silently return zero events even though the receipt is genuinely sitting on the relay, because the fetch raced the WebSocket handshake. Building the client with an explicit `connection_timeout` (e.g. `Options::new().connection_timeout(Some(Duration::from_secs(8)))` + `Client::with_opts`) makes `connect()` actually block per-relay until connected (or that timeout elapses) before you query — worth checking for on any one-shot connect-fetch-disconnect polling pattern, since it fails silently rather than erroring.

---

## Tier 4: Manual fallback (preimage paste → screenshot)

**Mechanism:** Two sub-tiers, only the first of which is actually cryptographic. The payee copies the preimage shown in their wallet's payment history and pastes it for manual matching against the invoice's payment hash (SHA256(preimage) == payment_hash, verified server-side in `confirm_manual_payment`) — this genuinely proves payment, it's just not automatic. If the wallet doesn't even expose the preimage clearly, it degrades further to a screenshot of the completed payment.

**Requirements:** None on the payee's backend — this is the tier you fall to when nothing else is available.

**The screenshot sub-tier has no server-side verification, by design, not as an unfinished feature.** A screenshot isn't cryptographically checkable — there's no equivalent of the preimage hash check for an image — so MoreInLaw - Online never attempts to inspect the uploaded file's content (`paymentProofKey`, a plain presigned-upload key); it's surfaced to the lawyer for manual human review before they confirm the booking. This is the deliberately-weakest, last-resort rung of the tier chain, below preimage-paste, below NIP-57, below NWC, below LUD-21 — treat it as "human-in-the-loop trust," not a gap waiting to be closed with more code.

**Applies to:**
- **Wallet of Satoshi** — no LUD-21, no NWC, no BOLT12. WoS *does* qualify for Tier 3 (NIP-57 zaps, see above), which is why it's no longer the automatic floor case it once was — this manual tier now only applies if the wallet's NIP-57 support is ever unavailable (e.g. the wallet stops advertising `allowsNostr`, or a zap receipt never arrives within the invoice's expiry window).
- **Strike** — historically had no LNURL implementation at all; worth re-confirming current state but assume manual until proven otherwise.
- **Muun** — deprioritized project, minimal LNURL beyond basic send.
- **BlueWallet (LN mode)** — basic LNURL-pay sending only.

**Caveat:** Preimage-paste still requires the lawyer to do something after every payment. It's better than a screenshot (machine-checkable via hash comparison) but it's still manual and still trusts the lawyer to actually do it and do it honestly-ish (a lawyer could paste a fake string, though a wrong preimage fails the hash check trivially, so the failure mode is "didn't bother" more than "successfully lied").

---

## Privacy hardening: private relays for NIP-47 and NIP-57

Even where content is encrypted (NIP-47) or the request is private (NIP-57, see Tier 3 above) or the exact-hash guarantee holds (all tiers), relay choice still matters: public relays expose *metadata* (which pubkeys talked, when, how often) for NWC, and expose the recipient pubkey + amount + relay set for NIP-57, private request or not. Routing either protocol's traffic through a private, access-controlled relay closes that remaining gap.

**Status: not yet done, deliberately scoped as a separate follow-up, not blocking.** MoreInLaw - Online does not currently operate any Nostr relay of its own — every relay it touches today is a third-party public `wss://` endpoint. Standing one up is real infrastructure work (deployment, TLS, ongoing operation), analyzed in full in `nostr/RELAY-ARCHITECTURE-ANALYSIS.md` for a much larger goal (federated cross-instance lawyer directory) than this payment-privacy need alone justifies. For just closing this gap, the relevant slice of that doc is its §11 "interim test relay" (a minimal stock `strfry` instance) — but even that hasn't been built yet. Until it is, `DEFAULT_RELAYS` stays hardcoded to public relays.

**For NIP-47 (NWC):** the relay is chosen by the lawyer's own wallet service, encoded in the `relay=` parameter of the NWC connection string they generate and paste into MoreInLaw - Online's Wallet settings — MoreInLaw - Online cannot change this on their behalf. Recommend pointing their NWC-capable wallet (e.g. a self-hosted Alby Hub instance) at a private relay instead of a public default.

**For NIP-57 (zaps):** MoreInLaw - Online constructs the zap request itself (`nip57_service::build_zap_request`, `webrtc/src-rust/paywall/src/services/nip57.rs`), and currently hardcodes `DEFAULT_RELAYS` to public relays (`relay.damus.io`, `relay.snort.social`, `relay.primal.net`, `nos.lol`, `relay.nostr.band`). This is within MoreInLaw - Online's own control — the `relays` tag on the zap request could point at a private relay instead, once one exists. **Known limitation, independent of whether a private relay is ever stood up:** not every wallet's LNURL backend honors the requested `relays` tag; some hardcode their own default relay set for publishing receipts, so even a private relay reduces exposure but doesn't eliminate it — LUD-21 and NWC should still be preferred over NIP-57 whenever available, which the tier order above now reflects.

**How to obtain a private relay, cheaply:**

| Option | Cost | Notes |
|---|---|---|
| Self-host `strfry` or `nostr-rs-relay` on a small VPS (Hetzner, DigitalOcean, Netcup) | ~$5/month | Full control; enable **NIP-42 auth** to require both MoreInLaw - Online's backend and the lawyer's wallet/LNURL service to authenticate before read *or* write, so no outside party can even subscribe. A 1GB RAM VPS is enough for this traffic volume. |
| Self-host on hardware already owned (Raspberry Pi, home server, Umbrel/Start9 node) | ~$0 (electricity only) | Same software, no recurring hosting cost; requires port-forwarding/dynamic DNS or a tunnel for external reachability. |
| Managed private-relay hosting (e.g. NostrRelay.com-style services) | Often free tier, low-cost paid tiers | Handles TLS/reverse-proxy/uptime; whitelists by pubkey without needing your own ops work. |
| Serverless relay (e.g. a Cloudflare Workers–based relay) | Near-$0 at low request volume | Supports pubkey allowlisting; good fit for the low, bursty traffic pattern of per-invoice zap receipts and NWC lookups. |

Whichever option is chosen, enable **NIP-42** (`AUTH`) so the relay only accepts connections from authenticated, whitelisted pubkeys — this is what actually prevents public read/write, not just relay obscurity. A single small private relay can serve both the NIP-47 and NIP-57 use cases at once, since both just need "a relay only trusted parties can read from and write to."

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

### Tier 3: NWC only (no BOLT12 receive confirmed)

| Wallet/Service | Notes |
|---|---|
| **Mutiny Wallet** | Native NWC, no BOLT12 confirmed |
| **LNbits** | NWC extension available, separate from its LUD-21 status above |
| **Zeus (LND backend)** | Gains NWC-equivalent access only via a paired service like Alby Hub — Zeus itself still has no independent ledger |

### Tier 4: NIP-57 zap receipts (no BOLT12, LUD-21, or NWC needed)

| Wallet/Service | Notes |
|---|---|
| **Wallet of Satoshi** | Confirmed `allowsNostr` support — this is what lifts WoS out of the manual-only tier |
| **Alby (getalby.com addresses)** | Zap-compatible in addition to its LUD-21 support above |
| **Stacker News** | Zap receipts are core to its own tipping mechanic |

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
3. **If Alby Hub, Mutiny, Coinos, LNbits, or Zeus-connected-to-one-of-these:** request a read-only NWC connection string scoped to `lookup_invoice` + `list_transactions` only — preferred over NIP-57 below since NWC traffic is encrypted end-to-end (see the privacy note in Tier 2 above), and recommend they point their wallet service at a private relay rather than a public default while you're at it (see "Privacy hardening" above).
4. **If the wallet's LNURL-pay metadata advertises `allowsNostr`** (e.g. Wallet of Satoshi, Alby, Stacker News) and no NWC connection was set up in step 3: nothing further to ask — NIP-57 zap verification works automatically as long as the lawyer has an `npub` on file, which every lawyer already does.
5. **If Strike, Muun, BlueWallet, or unknown:** fall back to preimage-paste as the working floor, with screenshot as the last resort only.
6. **Re-check periodically** — wallet feature support changes fast (BTCPay only added LUD-21 in 2026; Alby Hub's BOLT12 support is version-gated; a wallet could add or drop `allowsNostr` at any time). Treat any hardcoded capability list as a snapshot, not a permanent fact.
