# Marmot/MLS Web Chat: Epic and Tickets (AD-65)

Build plan for the **primary** web chat transport chosen in
`docs/chat-marmot-decision.md`: MLS-over-Nostr (Marmot) via the MIT `mdk-core`
toolkit compiled to WebAssembly. This is a **new epic**; the NIP-17 work in
`docs/chat-nostr-epic.md` (T1–T5, shipped) remains the **fallback** and is reused
where transport-agnostic (optimistic UI, cache patterns), not rebuilt.

## Why a separate epic

NIP-17 and Marmot/MLS are different protocols (different event kinds, group state,
storage model). The NIP-17 epic's acceptance criteria are NIP-17-specific and
shipped; this epic owns the MLS architecture without rewriting that record.

## Ground rules / decisions carried in

- **Licensing:** `mdk-core` + OpenMLS are MIT → MIL - Online web stays proprietary
  (see decision doc §5). Do **not** vendor the AGPL White Noise app/`whitenoise-rs`.
- **Interop (confirmed):** VD-mobile is committed to `whitenoise-rs`/MLS, which is
  built on MDK → same protocol; web-on-`mdk-core` ↔ mobile is the goal.
- **Execution model:** run `mdk-core`/OpenMLS on the **main thread** behind a narrow
  **async facade** (`mlsEngine`). OpenMLS is single-threaded in WASM (needs only
  secure randomness + current time via the `js` feature — OpenMLS Book), so **no
  wasm threads / SharedArrayBuffer / COOP-COEP** — which also avoids breaking the
  app's cross-origin resources (video/PeerJS/S3/CDN). Because the facade is
  Promise-returning, moving it into a Web Worker later is a zero-cost migration if
  profiling ever demands it.
- **Flag:** add `"mls"` to `CHAT_TRANSPORT`; ship behind it, NIP-17 stays default
  until this epic is verified.
- **NIP-07 signers:** unsupported (MLS needs the nsec locally), same as NIP-17.
- **WASM loading:** prefer Vite `?url` static-asset path (zero-plugin, proven by
  `NoiseSuppression.ts`); avoid third-party wasm plugins unless forced (rolldown-
  vite compat risk).

## Build order

`M1 (wasm build)` → `M2 (state persistence)` + `M3 (relay I/O)` + `M4 (keys/group)`
→ `M5 (MlsChatSocket + useChat)` → `M6 (UI + fallback)` → `M7 (interop + security)`.

---

```md
# [EPIC] AD-65 — Marmot/MLS web chat over WebAssembly
## 💡 Story
We are making Marmot/MLS (MLS-over-Nostr, via the MIT mdk-core toolkit compiled to WebAssembly) the primary web chat transport, so a user's messages are the same end-to-end-encrypted conversation on both the MIL - Online web app and MIL - Offline mobile (which uses the MDK-based whitenoise-rs), with forward secrecy and a path to group chat. NIP-17 remains the fallback behind CHAT_TRANSPORT.
## 🛠️ Acceptance Criteria
- [ ] mdk-core compiles to WebAssembly and loads in the browser and the VD WebView via the existing Vite ?url asset path.
- [ ] A full create-group + encrypt + send + receive + decrypt round-trip works in-app over real Nostr relays (NIP-EE), 1:1.
- [ ] MLS group state persists in IndexedDB (snapshot/restore), survives reload, is per-user and wiped on logout.
- [ ] A new MlsChatSocket implements the existing ChatSocketHandlers contract and drops into useChat behind CHAT_TRANSPORT="mls" with no change to LawyerMessages/calendar.
- [ ] Interop verified: our client ↔ our client, then ↔ a reference build, then ↔ the real White Noise app; security review before any client use.
- [ ] Verified in a browser and inside the VD WebView.
## 📜 Notes
- Licensing: mdk-core/OpenMLS are MIT (decision doc §5) — do not vendor AGPL whitenoise-rs/app code.
- Reuse transport-agnostic NIP-17 pieces (optimistic UI, connection-state UI, resolvedPeerId attribution). Do not reuse chatCache for MLS state.
- Media (images/files) is a later product phase. NOTE (found during M1): media deps
  (`image`/`blurhash`/`fast-thumbhash`) are **non-optional** in `mdk-core` 0.8.0 — they
  cannot be feature-disabled, so the wasm includes them (~2.9M release). Trimming needs
  an upstream feature gate or a fork; not MVP-blocking.
## 📚 Resources
- docs/chat-marmot-decision.md ; docs/chat-marmot-poc-findings.md ; docs/chat-marmot-feasibility-plan.md
- MDK https://github.com/marmot-protocol/mdk ; OpenMLS https://github.com/openmls/openmls ; NIP-EE https://nips.nostr.com/ee ; MLS RFC 9420
```

---

```md
# M1 — Compile mdk-core to WebAssembly and expose it via an async mlsEngine facade
## 💡 Story
We need mdk-core running in the browser so all MLS crypto happens client-side. Produce a thin Rust wrapper crate over mdk-core (+ mdk-memory-storage), build it with wasm-pack --target web, and expose it to the app through a narrow async TS facade (mlsEngine) — so callers never touch wasm directly and the engine can later move to a Web Worker without any caller change.
## 🛠️ Acceptance Criteria
- [ ] New wasm32 build: add the wasm32-unknown-unknown target and a cargo→wasm-pack build step (script + CI); decide in-repo crate location.
- [ ] An async `mlsEngine` TS facade is the ONLY wasm entry point, exposing create-identity, create/join-group, encrypt, decrypt (all Promise-returning).
- [ ] The .wasm loads via the ?url asset pattern (per NoiseSuppression.ts) with no third-party Vite wasm plugin; if ESM-import/top-level-await proves necessary, evaluate vite-plugin-wasm against rolldown-vite first.
- [ ] Wasm is lazily, asynchronously instantiated on first chat open (not on app startup).
- [ ] Runs on the main thread; NO SharedArrayBuffer / COOP-COEP for the MVP.
- [ ] Optimized wasm size recorded (~2.9M release; media deps non-optional in mdk-core 0.8, so included — trimming deferred upstream).
## 📜 Notes
- Threading decision (RESOLVED): run on the MAIN THREAD. OpenMLS is single-threaded in WASM — it needs only secure randomness + current time via the `js` feature, no threads/SharedArrayBuffer (OpenMLS Book: https://book.openmls.tech/user_manual/wasm.html). 1:1 per-message ops are sub-ms–low-ms (under a frame); the only real cost is the one-time ~2.9M wasm instantiation, handled by lazy async instantiateStreaming. Avoiding COOP/COEP is deliberate — enabling it would break the app's cross-origin resources (video/PeerJS/S3/CDN).
- Web Worker is DEFERRED, not rejected: there's no Worker precedent in-repo (only AudioWorklet) and rolldown-vite worker bundling is unexercised, so it's greenfield risk for no proven gain now. The async mlsEngine facade makes a later move to a Worker (Comlink/postMessage) transparent to callers — do it only if profiling shows a stall (e.g. large-group commits).
- Precedent: src/components/Utils/NoiseSuppression.ts loads rnnoise.wasm via `?url` and feature-detects `typeof WebAssembly` — reuse both patterns. Bundler is rolldown-vite (Vite 8) — verify any plugin's compat.
- Toolchain today has no wasm target / cdylib / wasm-pack (rust-toolchain.toml, src-rust). This ticket adds that wiring.
## 📚 Resources
- OpenMLS Book (WASM) https://book.openmls.tech/user_manual/wasm.html ; src/components/Utils/NoiseSuppression.ts ; vite.config.ts ; src-rust/rust-toolchain.toml ; wasm-pack --target web
```

---

```md
# M2 — Persist MLS group state in IndexedDB (snapshot/restore)
## 💡 Story
MLS keeps ratchet/epoch state that must survive reloads. Use mdk-memory-storage's in-memory store with snapshot/restore: load a snapshot on chat open, save after changes. Store it in IndexedDB, isolated per user and wiped on logout.
## 🛠️ Acceptance Criteria
- [ ] A new IndexedDB store/DB for MLS state (keyed by group id + owner npub), separate from chatCache's per-peer ChatMessage store.
- [ ] Load snapshot on open; persist after each state-changing operation; state survives reload and VD WebView restart.
- [ ] Per-user isolation and logout wipe (mirror chatCache's per-npub DB naming + clearChatCache).
## 📜 Notes
- chatCache.ts CANNOT be reused (schema is peerNpub::id ChatMessage rows). Reuse the `idb` dep and the per-npub DB + clearChatCache logout-wipe pattern only.
- Storage is synchronous in MDK; IndexedDB is async → snapshot-in/snapshot-out avoids an async bridge (confirmed in PoC findings).
## 📚 Resources
- src/components/Utils/chatCache.ts (pattern only) ; docs/chat-marmot-poc-findings.md (storage section) ; idb@8
```

---

```md
# M3 — Nostr relay transport for MLS events (NIP-EE)
## 💡 Story
We need to publish and subscribe MLS/NIP-EE events (key packages, welcomes, group messages) over Nostr relays from JS, reusing the app's existing relay infrastructure.
## 🛠️ Acceptance Criteria
- [ ] Publish/subscribe the NIP-EE event kinds for 1:1 messaging over multiple relays.
- [ ] Reuse the SimplePool + relay-resolution/ranking approach from the NIP-17 transport (module-level pool, EOSE handling, connectivity polling).
- [ ] Dedupe and ordering handled like the NIP-17 transport.
## 📜 Notes
- Template: nostrDmSocket.ts (singleton pool, subscribeMany, buffer→EOSE→flush, checkConnectivity→onReconnected, relay ranking via relayScoring).
- Relay I/O stays in JS/TS; only crypto is in wasm.
## 📚 Resources
- src/components/Utils/nostrDmSocket.ts ; src/components/Utils/relayScoring.ts ; NIP-EE https://nips.nostr.com/ee
```

---

```md
# M4 — Identity, key packages, and group lifecycle (1:1 first)
## 💡 Story
We need to turn a user's Nostr identity into MLS credentials, publish key packages, and create/join a 1:1 group keyed to a peer npub — with a forward path to real group chat.
## 🛠️ Acceptance Criteria
- [ ] Derive/hold MLS identity from the user's nsec (NIP-07 signers rejected, like NIP-17).
- [ ] Publish/fetch key packages; create a group and add the peer; join via welcome.
- [ ] Map an MLS conversation to a peer npub so useChat's (peerNpub) call shape still works.
- [ ] 1:1 first; group-chat data model left open, not blocked.
## 📜 Notes
- NIP-07 gate mirrors NostrDmSocket (onError "NIP07_UNSUPPORTED").
- Group-vs-1:1 is the main open product question (decision doc §10).
## 📚 Resources
- docs/chat-marmot-decision.md ; MDK docs ; NIP-EE
```

---

```md
# M5 — MlsChatSocket transport + useChat integration
## 💡 Story
Wire M1–M4 into a MlsChatSocket that implements the existing chat transport contract, so the UI runs on MLS behind CHAT_TRANSPORT="mls" with no UI rewrite.
## 🛠️ Acceptance Criteria
- [ ] MlsChatSocket: constructor(peerNpub, handlers), send(body):boolean, close():void; drives onOpen/onHistory/onMessage/onError/onClose/onReconnected like NostrDmSocket.
- [ ] Widen CHAT_TRANSPORT to "websocket" | "nostr" | "mls" (config/api.ts) + .env.example line.
- [ ] useChat: add MlsChatSocket to the socketRef union (L72), the construction ternary (L246), and an MLS branch for resolvedPeerId/is-mine (L116-121, L285-286) if MLS sender id ≠ hex pubkey.
- [ ] Emits ChatMessage rows compatible with optimistic send, retry, and the read cache.
## 📜 Notes
- Product call sites (LawyerMessages.tsx:104, calendar.tsx:182) need no change if resolvedPeerId stays meaningful.
- Keep the NIP-17 read-cache write-through (chatCache) for message history; MLS *group state* uses M2's separate store.
## 📚 Resources
- src/hooks/useChat.ts ; src/components/Utils/chatSocket.ts (contract) ; src/config/api.ts
```

---

```md
# M6 — UI wiring, connection state, and WASM feature-detect/fallback
## 💡 Story
Surface connection state and gracefully handle environments where the MLS wasm can't run, reusing the existing chat UI.
## 🛠️ Acceptance Criteria
- [ ] Connection/reconnecting state shown (reuse existing status UI).
- [ ] Feature-detect WebAssembly support; if unavailable, fall back cleanly (mirror NoiseSuppression.ts's typeof WebAssembly guard) — surface a clear state, don't crash.
- [ ] Verified in a browser and inside the VD WebView.
## 📜 Notes
- LawyerMessages/calendar already render from useChat; this is status + fallback, not a rewrite.
## 📚 Resources
- src/components/Admin/Messages/LawyerMessages.tsx ; src/components/Client/Calendar/calendar.tsx ; src/components/Utils/NoiseSuppression.ts (feature-detect pattern)
```

---

```md
# M7 — Interop and security testing (self → reference → White Noise)
## 💡 Story
Prove correctness from cheap to strict before any client use.
## 🛠️ Acceptance Criteria
- [ ] Our client ↔ our client (all the product needs).
- [ ] Our client ↔ a small reference build from the same toolkit (cheap correctness check).
- [ ] Our client ↔ the real White Noise app (gold-standard, before client use only).
- [ ] Security review of key handling, storage, and the wasm boundary.
## 📜 Notes
- Media (images/files) is a later phase; out of scope here.
## 📚 Resources
- docs/chat-marmot-feasibility-plan.md (test strategy) ; White Noise app
```

---

## Downstream / open items

- VD-mobile's protocol commitment (`whitenoise-rs`/MLS, the interop driver) is
  **confirmed** — the interop premise holds.
- Decide group-chat scope (decision doc §10) before M4.
- NIP-17 fallback live verification still outstanding (see `chat-nostr-epic.md`).
- Child ticket numbers (M1–M7) get GitHub AD-numbers at issue-creation time.
