# Decision Memo — Web chat: NIP-17 → Marmot/MLS (White Noise via MDK-over-WASM)

**Status: DECIDED (pending named verification items below).** Supersedes the
"wait / native-only" recommendation in `chat-nostr-epic.md` (T6) and
`chat-marmot-strategy.md` for the **web** path. Companion docs:
`chat-marmot-strategy.md`, `chat-marmot-feasibility-plan.md`,
`chat-marmot-poc-findings.md`, `chat-nostr-epic.md`.

## 1. Decision (TL;DR)
Pivot the MIL - Online **web** chat off NIP-17 onto **Marmot/MLS (MLS-over-Nostr)**
using `mdk-core` compiled to WebAssembly — the same protocol family VD-mobile
will run via `whitenoise-rs`. The shipped NIP-17 stack (T1–T5) becomes the
**fallback behind the `CHAT_TRANSPORT` flag, not the primary**. Licensing:
MIL - Online web will be open-sourced under AGPL-3.0 (accepted), so we **reuse
`mdk-core` directly** — the fastest, PoC-proven path — instead of clean-rooming
on OpenMLS.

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
- **Clean-room MLS on OpenMLS (permissive) + own NIP-EE wiring — not chosen.**
  Viable and keeps AGPL out, but is real from-spec engineering, not PoC-proven,
  and the licensing constraint that motivated it (keeping web proprietary) no
  longer applies.
- **`mdk-core` (Rust White Noise/Marmot core) via WASM — CHOSEN.** PoC-proven,
  reuses the same core VD-mobile uses → maximum web↔mobile interop fidelity,
  fastest route to MVP.

## 4. Platform reality
White Noise support today: Android ✅, iOS ✅; **web, macOS, Windows, Linux =
planned**. MVP scope = **web + Android + iOS**. VD-mobile (Tauri, cross-platform)
covers Android/iOS natively via `whitenoise-rs`. Web is "planned" upstream, so
**we implement web support ourselves via WebAssembly** — which is exactly what
AD-54 validated.

## 5. Licensing decision (resolved)
AGPL-3.0 binds **each program that bundles the code**, per-program:
- VD-mobile links `whitenoise-rs` → VD is AGPL-bound (already accepted).
- AD-54 bundles `mdk-core` (same AGPL codebase) into the **MIL - Online web app**
  → MIL - Online web becomes a program incorporating AGPL, so **MIL - Online web
  inherits AGPL** (must offer its source under AGPL; the network clause triggers
  on *serving* it, not just distributing a binary).

**Decision: accepted** — both VD and MIL - Online web will be open-sourced under
AGPL, so we reuse `mdk-core` directly. This **overrides** the earlier
T6/strategy recommendation to avoid AGPL via OpenMLS-from-spec — that was
contingent on MIL - Online staying proprietary, which is no longer the
constraint.

**Consequence to acknowledge (not re-decide):** AGPL is not per-module — linking
`mdk-core` into the web app makes the *entire combined MIL - Online web app* (auth,
bookings, payments, admin — not just the chat) subject to AGPL source-offer
obligations. That is a bigger commitment than open-sourcing VD alone.

**Verification TODO before build kickoff:**
- Confirm exact licenses of `mdk-core`, `mdk-memory-storage`, and OpenMLS
  (docs assert toolkit = AGPL, OpenMLS = permissive "to confirm").
- Confirm the firm/business formally accepts open-sourcing the *whole* MIL - Online
  web app, and that AGPL §13 network-clause compliance (public source offer) is
  planned.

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
against a moving upstream; AGPL compliance execution; the from-scratch relay +
IndexedDB-snapshot plumbing.

## 8. Impact on the shipped NIP-17 work (T1–T5)
Keep NIP-17 as the fallback behind `CHAT_TRANSPORT`; do **not** delete it.
- T1 (optimistic UI), T2 (IndexedDB cache), T3/T4 (relay connection/latency) are
  largely transport-agnostic and mostly carry over.
- T5 (NIP-17 transport) becomes the fallback path, not primary.
- T7 (cutover) and T9 (conversation list from cache) get re-scoped around MLS.

## 9. Recommendation / next step
Proceed to a **Step-2 build plan** (new ticket, e.g. AD-55) for the MLS-over-WASM
web chat. Before build kickoff: close the §5 verification TODOs and reconcile the
now-stale docs (T6 resolution, `chat-marmot-strategy.md`) to record this pivot.

## 10. Open items
- License verification + firm sign-off on open-sourcing the whole web app (§5).
- Is **group chat** a near-term requirement? MLS's biggest edge is groups; even
  1:1-only, the pivot still buys interop + forward secrecy.
- Trim the ~2.4 MB wasm (drop image code) — bundle-size budget for the web app.
