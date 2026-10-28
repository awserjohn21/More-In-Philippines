# Progressive Payment Testing: Regtest → Signet → Mainnet

**Purpose:** A staged testing plan for the Lightning payment verification tiers described in [BTC_WALLETS_OVERVIEW.md](BTC_WALLETS_OVERVIEW.md) (LUD-21, NWC/NIP-47, NIP-57, manual fallback). Each stage costs less and iterates faster than the one after it — don't skip straight to mainnet with real sats until the flow already works on fake ones.

**Why progressive, not just "test on mainnet with small amounts":** regtest and signet let you break things, replay the same payment a hundred times, and fund wallets for free — mainnet testing burns real (if small) sats per attempt and can't be reset. Bugs in invoice parsing, relay timing, or DB state are far cheaper to find before a wallet with real money is involved.

| Stage | Network | Cost | What it validates |
|---|---|---|---|
| 1 | Regtest (local, isolated) | Free, instant blocks | Basic invoice mint → pay → confirm plumbing, independent of any one payment backend |
| 2 | Signet (Mutinynet) | Free faucet sats | Real relay/network latency, real wallet apps, still zero financial risk |
| 3 | Mainnet | Real sats (keep amounts tiny) | The actual wallets/services lawyers will use in production, per verification tier |

---

## Stage 1 — Regtest with Lightning Polar

**Why Polar, and not just BTCPay's own regtest mode:** BTCPay Server can already run against a regtest backend, but relying on it alone as *both* invoice issuer and payer only tests BTCPay's own internal wallet paying itself. [Polar](https://lightningpolar.com/) ([GitHub](https://github.com/jamaljsr/polar)) gives you independent LND/CLN/Eclair nodes on the same regtest chain — use one as a genuinely separate **payer wallet**, so the invoice your paywall server generates gets paid by a real, different Lightning implementation instead of round-tripping through the same stack that issued it. This is the closer analog to "a client with their own wallet pays a lawyer's invoice."

### Setup

1. Install [Polar](https://lightningpolar.com/) (Docker Desktop required on Mac/Windows; Docker Server + Compose on Linux).
2. Create a new regtest network with at least two Lightning nodes (e.g. one LND, one CLN) plus the bundled `bitcoind` backend.
3. Start the network, then use Polar's **Mine** button to generate blocks and fund each node's on-chain balance from the built-in regtest faucet.
4. Open a channel between the two nodes (Polar's UI: drag one node onto another, or use the "Open Channel" action) so they can route payments to each other.

### Wiring into MoreInLaw - Online

The paywall server's Tier 1/2 flows expect a **lud16 Lightning Address** resolving to an LNURL-pay endpoint (`users.lightning_contact`) — a bare Polar LND/CLN node doesn't expose one natively. For regtest, the practical options are:

- **Lawyer side:** point BTCPay Server's own regtest Lightning setup at one Polar node as its backend (BTCPay has a documented "connect to an existing LND node" flow) — this is how you get a `lightning_contact`/BTCPay-issued invoice to test against.
- **Payer side:** use a *second, independent* Polar node's own "Create Invoice" / "Pay Invoice" UI to actually settle the BOLT11 your paywall server returns — this is the "another tester besides BTCPay" the whole point of this stage.

### What to validate here

- `GET /generate-invoice?lawyer_id=…` returns a BOLT11 that a completely different node (the Polar payer) can decode and pay.
- `GET /check-payment?invoice_id=…` flips to `paid: true` once the Polar node settles it — confirms the BTCPay-polling path (`lawyer_btcpay_lightning_fallback` / on-chain tiers) end to end, independent of any Nostr or LUD-21 machinery.
- Regtest is also the cheapest place to test the **on-chain fallback tier** (`lawyer_onchain_fallback`) — Polar's faucet-and-mine cycle lets you generate confirmations instantly instead of waiting on real block times.

**Not testable at this stage:** LUD-21 `verify`, NWC, and NIP-57 all depend on real Nostr relays and/or a real LNURL-pay-capable wallet service (Alby Hub, Wallet of Satoshi, etc.) — none of which have a meaningful regtest presence. Regtest only proves the BOLT11 mint/pay/poll plumbing works; move to Stage 2 for anything Nostr-shaped.

---

## Stage 2 — Signet with Mutinynet

**Why Mutinynet specifically:** [Mutinynet](https://mutinynet.com/) is a custom signet with ~30-second blocks (vs. mainnet's ~10 minutes) and a public faucet ([faucet.mutinynet.com](https://faucet.mutinynet.com/)) — fast enough to iterate on, but running over real relay/network infrastructure with real wallet apps, unlike Polar's fully local containers. This is the stage where Nostr-based tiers (NWC, NIP-57) become testable for the first time, since they depend on public relay round-trips that regtest can't simulate.

### Setup

1. Fund a Mutinynet-compatible wallet from the faucet — [Mutiny Wallet's signet build](https://signet-app.mutinywallet.com) is the reference client, and it's LDK-based (same backend family as Alby Hub), so behavior transfers reasonably well to Stage 3's Alby Hub testing.
2. Point MoreInLaw - Online's paywall server config at signet where relevant — this repo's dev config already runs against whatever chain the lawyer's own backend is configured for, so the change is on the **wallet/backend side**, not MoreInLaw - Online's code.
3. **Zeus** can connect to a self-run signet LND/CLN node, or to a signet-configured Alby Hub instance, giving you an NWC-capable client on signet.

### What to validate here

- **NIP-57 (zap receipts):** a signet-funded wallet advertising `allowsNostr` (check whether your Mutinynet wallet's LNURL-pay metadata sets this — not all do) lets you exercise the full zap request → zap receipt round-trip against **real public relays**, catching the exact class of bug called out in `BTC_WALLETS_OVERVIEW.md`'s "Implementation gotcha" (relay connection timing races).
- **NWC (NIP-47):** if your signet wallet/backend exposes an NWC connection string, this is the first stage where `nwc_lookup_invoice`/`list_transactions` can be exercised against a real (if fake-money) ledger.
- Relay behavior, timing, and encoding bugs are far more likely to surface here than on regtest, since you're now going over the actual `wss://` relay infrastructure `nip57.rs`'s `DEFAULT_RELAYS` talk to.

**Caveat:** not every wallet has a signet build, and feature parity with the mainnet app isn't guaranteed (e.g. BOLT12 support may differ) — treat signet as validating the *protocol* flow, and re-confirm wallet-specific quirks (like BOLT12) on mainnet in Stage 3.

---

## Stage 3 — Mainnet, tier by tier

Once Stages 1–2 pass, move to mainnet with **small real amounts** (the existing `consultation_fee_sats` minimum is 1 sat — start there). Test one verification tier at a time, using the wallet(s) that actually implement it, per `BTC_WALLETS_OVERVIEW.md`'s tier list.

### Tier 1 (LUD-21) — BTCPay Server

1. Point a lawyer test account's `lightning_contact` (Profile → Wallet, per [WALLET_PAYMENT_SETUP.md Step 1](WALLET_PAYMENT_SETUP.md#step-1--lawyer-sets-up-their-wallet-in-profile)) at a real BTCPay Server instance (v2.3.9+, required for `verify`) — either your own or a lawyer-hosted one per [Appendix A](WALLET_PAYMENT_SETUP.md#appendix-a--lawyer-btcpay-server-setup-instructions).
2. Generate an invoice from the client side and pay it with any real Lightning wallet.
3. Confirm in the DB that `invoices.direct_verification_method` is unset/NULL and `verify_url` is populated (LUD-21 doesn't set `direct_verification_method` — that column is only used by the NWC/NIP-57 tiers per `invoice.rs`) — and that `payment_method` in the `/generate-invoice` response was `lud21_direct`.

### Tier 2 (NWC / NIP-47) — Alby Hub, Zeus

1. **Alby Hub:** stand up an Alby Hub instance (self-hosted or managed), generate a **read-only** NWC connection string scoped to `lookup_invoice` + `list_transactions` (never `pay_invoice`), and paste it into the lawyer's Wallet settings. Confirm the non-blocking `/probe-nwc` capability check passes.
2. **Zeus:** since Zeus has no ledger of its own, this only tests the tier when Zeus is *paired with* Alby Hub (or another NWC-capable backend) — Zeus itself doesn't change the server-side test, it's just another payer-side wallet confirming the invoice is payable by a mainstream mobile app.
3. Pay the invoice, then confirm `payment_method: "nwc_verify"` in the response and `invoices.direct_verification_method = 'nwc'` in the DB.
4. **BOLT12 (Alby Hub only):** Alby Hub supports BOLT12 receive on its **LDK backend** (v1.18.2+, not LND). Generate/paste a BOLT12 offer (`lno1…`) into the lawyer's Wallet settings `bolt12_offer` field, confirm the payment modal shows it as the **primary QR** (per the BOLT12-first UI change), and pay via the offer. Confirm via `/confirm-offer-payment` that `nwc_find_offer_payment`'s amount/time-window heuristic match fires (`payment_method`/tier tag `nwc_offer_match`) — remember this is a **heuristic**, not exact-hash, match, so verify it doesn't false-positive against an unrelated incoming payment of the same amount in the same window.

### Tier 3 (NIP-57 zap receipts) — Phoenix, Wallet of Satoshi

1. **Wallet of Satoshi:** the wallet that originally motivated this tier — has no LUD-21 or NWC, but does advertise `allowsNostr`. Set the lawyer's `lightning_contact` to a WoS lightning address, pay the generated invoice from any wallet, and confirm `payment_method: "nip57_zap_verify"` / `invoices.direct_verification_method = 'nip57_zap'`.
2. **Phoenix / phoenixd:** confirm its LNURL-pay metadata also advertises `allowsNostr` for this tier (Phoenix's zap support has varied by version — re-check current status per the "capability list is a snapshot, not a permanent fact" caveat in `BTC_WALLETS_OVERVIEW.md`).
3. **BOLT12 (Phoenix only):** Phoenix/phoenixd has confirmed BOLT12 offer support. Generate/paste the lawyer's Phoenix BOLT12 offer into `bolt12_offer`, confirm it renders as the primary QR, and pay it. Since Phoenix has no NWC/ledger-query surface by default, this exercises the **manual "I've paid via the offer — check now"** confirmation path (`/confirm-offer-payment`) rather than an automatic NWC match — a good test of the fully-manual BOLT12 confirmation flow, distinct from Alby Hub's NWC-backed one above.
4. **Manual fallback regression check:** while testing WoS/Phoenix, verify what happens if you *simulate* `allowsNostr` being unavailable (e.g. a wallet that drops zap support) — confirm the flow correctly degrades to `lud16_manual_confirm` (preimage paste → screenshot) rather than erroring out.

---

## Verifying which tier actually fired

Regardless of stage, confirm the tier via three independent signals so a UI-level "it looks paid" isn't the only evidence:

1. **API response** — `payment_method` field from `/generate-invoice` (`lud21_direct`, `nwc_verify`, `nip57_zap_verify`, `lawyer_btcpay_lightning_fallback`, `lawyer_onchain_fallback`, `lud16_manual_confirm`).
2. **Database** — `invoices.direct_verification_method` (`nwc`, `nip57_zap`, or NULL for LUD-21/BTCPay/manual) and `invoices.paid`/`paid_at`.
3. **Server logs** — `invoice.rs` prints a distinct emoji-prefixed line per tier (`↩️` for LUD-21/NWC/BTCPay fallbacks, `⚡` for NIP-57) — cross-check the log line matches the tier you intended to exercise, especially when a lawyer has multiple tiers configured and you're confirming the priority order (NWC before NIP-57 per the current cascade) is actually what fired.

---

*Reflects the repository state at the time of writing. See [BTC_WALLETS_OVERVIEW.md](BTC_WALLETS_OVERVIEW.md) for the tier mechanics this doc tests, and [WALLET_PAYMENT_SETUP.md](WALLET_PAYMENT_SETUP.md) for how lawyers configure each field referenced above.*
