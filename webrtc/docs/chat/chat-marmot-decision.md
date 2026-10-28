# Decision — Web chat: NIP-17 → Marmot/MLS (White Noise via MDK-over-WASM)

**Status: DECIDED.** Supersedes the
"wait / native-only" recommendation in `chat-nostr-epic.md` (T6) and
`chat-marmot-research.md` for the **web** path. Companion docs:
`chat-marmot-research.md`, `chat-marmot-feasibility-plan.md`,
`chat-marmot-poc-findings.md`, `chat-nostr-epic.md`.

## 1. Decision (TL;DR)
Pivot the MoreInLaw - Online **web** chat off NIP-17 onto **Marmot/MLS (MLS-over-Nostr)**
using `mdk-core` compiled to WebAssembly — the same protocol family VD-mobile
will run via `whitenoise-rs`. The shipped NIP-17 stack (T1–T5) becomes the
**fallback behind the `CHAT_TRANSPORT` flag, not the primary**. Licensing:
`mdk-core` and OpenMLS are **MIT**, so reusing them keeps MoreInLaw - Online web
**proprietary** (no AGPL) — we **reuse `mdk-core` directly**, the fastest,
PoC-proven path, rather than clean-rooming on OpenMLS. (See §5.)

## 2. Why pivot — the forcing function
- **Primary — cross-platform interop.** Same `nsec`, but NIP-17 (kind 1059 → 14
  gift wrap) and MLS/Marmot (NIP-EE group events) are different protocols;
  messages under one are unreadable under the other. If VD-mobile commits to
  `whitenoise-rs`, the web app **must** also speak MLS or one user gets two
  disjoint, mutually-invisible inboxes across platforms.

  ```
  [ Same user, same nsec ]
        ├── Web app    → NIP-17  → NIP-44 + NIP-59 gift wrap → relay
        └── Mobile app → MLS     → Marmot (MLS over Nostr)   → relay
        ⇒ web and mobile cannot read each other's messages.
  ```
  Standardizing on Marmot/MLS on **both** platforms is the only way one identity
  yields one continuous conversation everywhere. This is the decisive reason.
- **Secondary — stronger crypto.** MLS adds forward secrecy + post-compromise
  security + native group chat; NIP-17 has none. This also closes the parked
  Double-Ratchet question (T6): MLS is the standardized way to get forward
  secrecy on Nostr.
- **Tertiary — the demo-day trigger.** NIP-17 send-speed inconsistencies
  surfaced live. Honest caveat: speed is likely tunable and is **not** the real
  driver — so "just optimize NIP-17" is *not* a viable alternative once mobile
  is committed to MLS. Interop is what forces the pivot.

## 3. Options considered
- **`marmot-ts` (TypeScript Marmot impl) — rejected.** Repo self-warns: Alpha,
  under heavy development, "API subject to breaking changes without notice,"
  relies on `ts-mls`, "not for production." Attorney rejected.
- **Clean-room MLS on OpenMLS + own NIP-EE wiring — not chosen.** Viable, but
  real from-spec engineering and not PoC-proven — and unnecessary: `mdk-core` is
  MIT, so there was never an AGPL constraint to engineer around (see §5).
- **`mdk-core` (the MIT Marmot toolkit core, on OpenMLS) via WASM — CHOSEN.**
  PoC-proven, and `whitenoise-rs` (VD-mobile's likely core) is itself built on
  MDK → maximum web↔mobile interop fidelity, fastest route to MVP.

## 4. Platform reality
White Noise support today: Android ✅, iOS ✅; **web, macOS, Windows, Linux =
planned**. MVP scope = **web + Android + iOS**. VD-mobile (Tauri, cross-platform)
covers Android/iOS natively via `whitenoise-rs`. Web is "planned" upstream, so
**we implement web support ourselves via WebAssembly** — which is exactly what
AD-54 validated.

## 5. Licensing (resolved — the toolkit is MIT)
Verified against the canonical `marmot-protocol/*` repos (GitHub license API,
crates.io API, raw LICENSE files):
- **MDK / `mdk-core`** (the reusable toolkit) = **MIT**; **OpenMLS** = **MIT**.
- **`whitenoise-rs`** (the White Noise app's Rust core) = **AGPL-3.0**;
  **`whitenoise`** (the app) = **AGPL-3.0**.

The AD-54 PoC and the web build use **`mdk-core` (MIT)** plus our own
UI/relay/storage — **not** `whitenoise-rs`. So **MoreInLaw - Online web carries no
copyleft and stays proprietary**: there is no AGPL obligation and no whole-app
open-sourcing. AGPL applies only to the White Noise *application* code, which we
do not use.

> Earlier drafts of this doc and the research docs called "the toolkit" AGPL.
> That conflated the **MIT toolkit (MDK/`mdk-core`)** with the **AGPL app core
> (`whitenoise-rs`)** — different artifacts. Corrected here.

**VD-mobile note:** if VD links `whitenoise-rs` (AGPL) it becomes AGPL-bound;
alternatively VD can build on MDK (MIT) directly and stay proprietary. That is a
mobile-side choice, out of scope for this web decision.

**Sources:** `marmot-protocol/mdk` (MIT), crates.io `mdk-core` v0.8.0 (MIT),
`openmls/openmls` (MIT), `marmot-protocol/whitenoise-rs` (AGPL-3.0),
`marmot-protocol/whitenoise` (AGPL-3.0).

## 6. What the PoC proved / didn't (from chat-marmot-poc-findings.md)
- **Proved:** `mdk-core` compiles to `wasm32`; full create-group + encrypt +
  decrypt round-trip in JS+WASM; optimized wasm ~2.4 MB (still includes unused
  image code — trimmable); storage plan confirmed (in-memory store's
  snapshot/restore ↔ IndexedDB, no async bridge needed).
- **Not yet proven (the build phase):** Nostr relay send/receive in JS (NIP-EE),
  IndexedDB snapshot persistence wired in, key/group handling, our React UI,
  wiring into the bookings-page chat, interop testing (our clients → a reference
  build → the real White Noise app), and a security review before client use.

## 7. Effort / risk
~**a few weeks for one capable developer** to a working web MVP, then interop
testing + security review before production. Risks: protocol is pre-release and
evolving; media (images) complicate the WASM build (defer, off for MVP); interop
against a moving upstream; the from-scratch relay + IndexedDB-snapshot plumbing.

## 8. Impact on the shipped NIP-17 work (T1–T5)
Keep NIP-17 as the fallback behind `CHAT_TRANSPORT`; do **not** delete it.
- T1 (optimistic UI), T2 (IndexedDB cache), T3/T4 (relay connection/latency) are
  largely transport-agnostic and mostly carry over.
- T5 (NIP-17 transport) becomes the fallback path, not primary.
- T7 (cutover) and T9 (conversation list from cache) get re-scoped around MLS.

## 9. Recommendation / next step
Proceed to a **Step-2 build plan** (new ticket, e.g. AD-55) for the MLS-over-WASM
web chat. Licensing (§5) is confirmed; the docs are reconciled. Remaining before
build kickoff: confirm VD-mobile's protocol commitment (the interop driver) and
complete the NIP-17 fallback live verification.

## 10. Open items
- Is **group chat** a near-term requirement? MLS's biggest edge is groups; even
  1:1-only, the pivot still buys interop + forward secrecy.
- Trim the ~2.4 MB wasm (drop image code) — bundle-size budget for the web app.
