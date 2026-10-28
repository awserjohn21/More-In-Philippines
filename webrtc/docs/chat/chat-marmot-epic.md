# Marmot/MLS Web Chat: Epic and Tickets (AD-65)

Build plan for the **primary** web chat transport chosen in
`chat-marmot-decision.md`: MLS-over-Nostr (Marmot) via the MIT `mdk-core`
toolkit compiled to WebAssembly. This is a **new epic**; the NIP-17 work in
`chat-nostr-epic.md` (T1–T5, shipped) remains the **fallback** and is reused
where transport-agnostic (optimistic UI, cache patterns), not rebuilt.

## Why a separate epic

NIP-17 and Marmot/MLS are different protocols (different event kinds, group state,
storage model). The NIP-17 epic's acceptance criteria are NIP-17-specific and
shipped; this epic owns the MLS architecture without rewriting that record.

## Ground rules / decisions carried in

- **Licensing:** `mdk-core` + OpenMLS are MIT → MoreInLaw - Online web stays proprietary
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
We are making Marmot/MLS (MLS-over-Nostr, via the MIT mdk-core toolkit compiled to WebAssembly) the primary web chat transport, so a user's messages are the same end-to-end-encrypted conversation on both the MoreInLaw - Online web app and MoreInLaw - Offline mobile (which uses the MDK-based whitenoise-rs), with forward secrecy and a path to group chat. NIP-17 remains the fallback behind CHAT_TRANSPORT.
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
- chat-marmot-decision.md ; chat-marmot-poc-findings.md ; chat-marmot-feasibility-plan.md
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
## ✅ STATUS: DONE (shipped later than originally scoped)
> **Update:** this was deferred at the time below was written (the naive `MemoryStorageSnapshot`
> approach genuinely didn't work, for the reasons the paragraph below explains), but persistence
> did ship — via the harder path this note predicted would be needed: a vendored storage layer
> under `mls-wasm/src/storage/` with `export_snapshot_bytes()`/restore, persisted to IndexedDB
> (one row per npub) by `mlsStateCache.ts`, and rebuilt on page reload. See
> `webrtc/docs/chat/mls-chat-architecture.md` and `webrtc/docs/chat/persistence-explained.txt`
> for the shipped design — MLS state is no longer session-only/lost-on-reload.

The premise below is WRONG for mdk 0.8: `MemoryStorageSnapshot` derives only `Clone` (not serde) and its fields are `pub(crate)` — it's an in-memory rollback checkpoint, NOT a serializable save-file, so it can't be written to IndexedDB. Persistence is still achievable (MDK's Group/Message derive serde; `openmls_memory_storage` has byte-level serialize/deserialize) but requires either a fork of mdk-memory-storage to add serde to the snapshot, or a custom serializable MdkStorageProvider — a real ticket, not a small one. Original decision at the time: defer, and accept session-only state under D1's non-durability. That decision was later revisited and persistence was built via the harder path — see the update note above.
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
- src/components/Utils/chatCache.ts (pattern only) ; chat-marmot-poc-findings.md (storage section) ; idb@8
```

---

```md
# M3 — Nostr relay transport for MLS events (NIP-EE)
## ✅ STATUS: DONE — src/components/Utils/mlsTransport.ts
Wire protocol (confirmed from mdk 0.8): key package = kind 30443 (published to user relays); welcome = kind 444 rumor NIP-59 gift-wrapped as 1059 to the peer; group message = kind 445 tagged `h` = nostr group id. Split: wasm mlsEngine = MLS crypto only; mlsTransport = relay I/O + gift-wrap. Functions: publishKeyPackage / fetchPeerKeyPackage / sendWelcome / sendGroupMessage / openInbox (subscribes 1059 #p + 445 #h, unwrap→joinGroup, decrypt→onMessage; dedupe by event id; refresh() to pick up newly-joined groups). Pool is injectable (default SimplePool) for testing. Needed a tiny M4 add: getGroups now returns nostrGroupId (hex) for the #h filter.
## 🛠️ Acceptance Criteria
- [x] Publish/subscribe the NIP-EE event kinds for 1:1 messaging over multiple relays.
- [x] Reuse the SimplePool + relay-resolution helpers from the NIP-17 transport. (Connection-state polling / onReconnected deferred to M5's socket wrapper.)
- [x] Dedupe by event id. (Ordering handled by mdk/timestamps.)
- [x] Verified end-to-end via npm run verify:mls-relay (real wasm + in-memory fake relay: KP→group→welcome→message→"Hi Bob!") + CI.
## 📜 Notes
- Template: nostrDmSocket.ts (singleton pool, subscribeMany, dedupe). Relay I/O + NIP-59 in JS; only MLS crypto in wasm. Gift-wrap via nostr-tools nip59.wrapEvent/unwrapEvent.
- Functions take pool + relays + ownSecretKey explicitly (decoupled from AuthContext) so they're testable; M5 supplies them from AuthContext/fetchDmRelays.
## 📚 Resources
- src/components/Utils/mlsTransport.ts ; src/components/Utils/nostrDmSocket.ts ; NIP-EE https://nips.nostr.com/ee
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
- chat-marmot-decision.md ; MDK docs ; NIP-EE
```

---

```md
# M5 — MlsChatSocket transport + useChat integration
## ✅ STATUS: DONE — src/components/Utils/mlsChatSocket.ts
## 💡 Story
Wire M1–M4 into a MlsChatSocket that implements the existing chat transport contract, so the UI runs on MLS behind CHAT_TRANSPORT="mls" with no UI rewrite.
## 🛠️ Acceptance Criteria
- [x] MlsChatSocket: constructor(peerNpub, handlers), send(body):boolean, close():void; drives onOpen/onMessage/onError/onClose. (onReconnected/connection-state parity → M6.)
- [x] Widen CHAT_TRANSPORT to "websocket" | "nostr" | "mls" (config/api.ts) + .env.example line.
- [x] useChat: MlsChatSocket added to the socketRef union + construction ternary; the is-mine/resolvedPeerId/NIP-07 checks now use `usesNostrIdentity()` (nostr OR mls) — MLS sender id IS the hex pubkey, so the Nostr attribution path is reused unchanged.
- [x] Emits ChatMessage rows compatible with optimistic send, retry, and the read cache (self-echo reconciles by body, same as the Nostr transport).
- [x] Verified: jest unit suite (mocked engine/transport) for the socket contract; build/tsc/lint green; no new jest regressions.
## 📜 Notes
- Group handshake (the crux): deterministic initiator = smaller hex pubkey creates the group + gift-wraps the welcome; the other joins via its inbox. onOpen fires once the group exists; sends before then are queued and flushed on ready.
- Product call sites (LawyerMessages/calendar) needed no change (resolvedPeerId stays meaningful).
- ACCEPTED LIMITATIONS (session-only, M2 deferred): the handshake re-runs each session and needs both parties to connect; if the peer never opened the chat (no key package published), the conversation stays "connecting". Richer connection-state/onReconnected is M6.
- Jest: added `?url`/wasm-glue moduleNameMapper stubs so the useChat→mlsChatSocket→mlsEngine import graph loads in jsdom.
## 📚 Resources
- src/components/Utils/mlsChatSocket.ts ; src/hooks/useChat.ts ; src/config/api.ts ; src/__tests__/chat/mlsChatSocket.test.ts
```

---

```md
# M6 — UI wiring, connection state, and WASM feature-detect/fallback
## ✅ STATUS: DONE
## 💡 Story
Surface connection state and gracefully handle environments where the MLS wasm can't run, reusing the existing chat UI.
## 🛠️ Acceptance Criteria
- [x] Connection state shown (reuse existing status UI). The status UI was already transport-agnostic (built for NIP-17): LawyerMessages renders open/connecting/unavailable/Reconnecting…, disables the input by status; calendar shows a spinner + guards sends. It works for MLS unchanged.
- [x] Feature-detect WebAssembly; if unavailable, fall back cleanly. useChat now gates `CHAT_TRANSPORT==="mls" && !isMlsSupported()` → status "unavailable" (reusing mlsEngine.isMlsSupported, the typeof WebAssembly guard), so an unsupported browser/WebView shows the "unavailable" UI instead of crashing on setup.
- [ ] Verified inside the VD WebView. (Browser path covered; WebView check is part of the M7 live/interop pass.)
## 📜 Notes
- Only real work: the WASM gate in useChat + widening the "unavailable" copy in both chat UIs (LawyerMessages/calendar) to cover BOTH causes (NIP-07 sign-in AND no-WebAssembly), since MLS adds the WASM reason. jest: added a useChat test asserting mls+!WASM → unavailable, no socket.
- DEFERRED: transport-level reconnect detection for MLS (so "Reconnecting…" actually fires on a relay blip) — mlsTransport/MlsChatSocket have no connectivity polling like NostrDmSocket.checkConnectivity; low urgency, revisit with M7.
## 📚 Resources
- src/hooks/useChat.ts ; src/components/Utils/mlsEngine.ts (isMlsSupported) ; src/components/Admin/Messages/LawyerMessages.tsx ; src/components/Client/Calendar/calendar.tsx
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
- chat-marmot-feasibility-plan.md (test strategy) ; White Noise app
```

---

## Downstream / open items

- VD-mobile's protocol commitment (`whitenoise-rs`/MLS, the interop driver) is
  **confirmed** — the interop premise holds.
- Decide group-chat scope (decision doc §10) before M4.
- NIP-17 fallback live verification still outstanding (see `chat-nostr-epic.md`).
- Child ticket numbers (M1–M7) get GitHub AD-numbers at issue-creation time.
