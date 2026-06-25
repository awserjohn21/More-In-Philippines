# Nostr Chat: Epic and Tickets

Planning doc for moving the client-lawyer chat back to Nostr and strengthening
speed, privacy, and encryption. Each ticket below is in its own code block so it
can be pasted verbatim into a GitHub issue (repo convention: Story / Acceptance
Criteria / Notes / Resources). Companion analysis: `docs/chat-architecture-decision.md`.

## Locked decisions

- **D1 - Direction:** commit fully to Nostr, reversing the decision memo. We
  accept the trade-offs (no control over storage location, no durability
  guarantee, weak retention/compliance enforcement).
- **D2 - Compliance posture:** full end-to-end. The firm itself cannot read
  messages (no compliance review, audit, or recovery).
- **D3 - Priority:** real-time speed first.

## Kanban sequence

`T1 + T2 (now)` → `T5 (NIP-17 core)` → `T3` → `T4` → `T7 (cutover/retire)` →
`T6 (Double Ratchet research task, can run in parallel)`. **T8 (secret-storage
hardening + cache encryption) is post-MVP.**

## Notes for the team

- Messages live on Nostr relays; the local cache is **IndexedDB** (the chat is
  web content in both the browser and the MIL - Offline WebView, so native
  SQLite is not available there).
- Libraries already installed: `@nostr-dev-kit/ndk` (relay pool / reconnection /
  NIP-65 outbox / Dexie cache) and `nostr-tools` (NIP-17/44/59 crypto). Reuse
  `NostrStates`, `NostrUtilsMan` (already publishes a kind-10002 relay list), and
  `NostrUtilsGlobal`.
- This work **retires** the recently built WebSocket + Postgres chat (see T7).

## Resolved decisions (previously open questions)

- **Encrypt the IndexedDB cache? No, not for the MVP.** The user's private key
  (`nsec`) is already stored in plaintext `localStorage` today, so encrypting
  only the message cache adds little real protection until key storage itself is
  hardened. Cheap mitigations now: clear the cache on logout and cap retention;
  relays remain the source of truth. Proper hardening (protect `nsec` + cache
  key, then encrypt the cache) is tracked as a post-MVP ticket, **T8**.
- **Self-host a relay? No, not now (no resources).** Use public relays plus each
  user's configured relays, with the IndexedDB cache for local durability.
  Durability remains a known, accepted trade-off under D1; revisit a self-hosted
  relay later if resources allow.

## Why IndexedDB, not SQLite (for the attorney)

A question that will come up: "can't the web app's chat just use SQLite?" The
short answer is **no, not for the web app - and here is exactly why.**

- The chat is part of the **MIL - Online web app**, which runs in two places: a
  normal web browser, and as a **WebView inside the MIL - Offline (VD) mobile
  app**. In both places the chat is **web content** (a web page).
- **SQLite is a native database.** It is available to native mobile/desktop
  code, not to a web page. A web page - even one displayed inside a WebView -
  **cannot open a native SQLite database**. The storage a web page is given by
  the browser/WebView engine is **IndexedDB**.
- So for the current MVP (chat = web content shown in a WebView), **IndexedDB is
  the correct and only practical local store**, and one IndexedDB implementation
  works in both the browser and the VD WebView. This is not a shortcut; it is the
  right tool for web content.
- **When would SQLite make sense?** Only if we later rebuild the chat as a
  **native part of the VD mobile app** (native code, not a web page). Native code
  can use SQLite (via Tauri's SQL plugin), and SQLite shines there for large
  local datasets and tight native integration. That is a separate, larger effort
  and a future decision, not part of this MVP.
- **Bottom line:** both IndexedDB and SQLite are local, on-device stores. The
  difference is which one the runtime can actually use: a web page gets
  IndexedDB; native code gets SQLite. Today the chat is a web page, so it is
  IndexedDB. SQLite becomes an option the day the chat goes native in VD.

---

## EPIC

```md
# [EPIC] Return the lawyer-client chat to Nostr: speed, privacy, encryption

## 💡 Story
We are moving the client-lawyer chat back to Nostr and strengthening real-time speed (top priority), privacy, and encryption, so that clients and lawyers get a fast, private, end-to-end-encrypted chat consistent with the app's Nostr-first philosophy. This epic tracks the migration and the seven enhancements.

## 🛠️ Acceptance Criteria
- [ ] Speed/UX tickets (optimistic send, IndexedDB cache) shipped first.
- [ ] NIP-17 send/receive working over multiple relays with smart reconnection and latency-based relay selection.
- [ ] The WebSocket + Postgres chat is fully retired at cutover.
- [ ] Double Ratchet feasibility decided via a short research task before any forward-secrecy build.
- [ ] Everything verified in the browser and inside the VD WebView.

## 📜 Notes
- Locked decisions: D1 commit fully to Nostr (reverses the decision memo); D2 full end-to-end (firm cannot read messages); D3 speed first.
- This retires the recently built WebSocket + Postgres chat (frontend chatSocket/useChat, backend websockets/chat.rs, api/chat.rs, message_crypto, conversations/chat_messages tables, CHAT_ENCRYPTION_KEY).
- Storage: messages live on Nostr relays; local cache is IndexedDB (the chat is web content in both the browser and the VD WebView; native SQLite is not available there).
- Libraries available: @nostr-dev-kit/ndk and nostr-tools. Reuse NostrStates, NostrUtilsMan (kind 10002 relay list), NostrUtilsGlobal.
- Children: optimistic UI, IndexedDB cache, NIP-17 DMs, persistent relay connections, relay latency/NIP-65, cutover/retire, Double Ratchet research task.

## 📚 Resources
- docs/chat-architecture-decision.md
- NIPs 17/44/59/65 and kind 10050 DM relay list: https://nips.nostr.com/
- Double Ratchet: https://github.com/nostr-protocol/nips/pull/1206 ; https://github.com/mmalmi/nostr-double-ratchet ; https://nips.nostr.com/ee
```

---

## T1 - Optimistic UI (do first)

```md
# Show sent chat messages instantly (optimistic UI)

## 💡 Story
We need sent messages to appear immediately, before relay confirmation, so the chat feels instant to clients and lawyers. (Serves the speed priority; transport-agnostic.)

## 🛠️ Acceptance Criteria
- [ ] A sent message renders right away with a "sending" state.
- [ ] On relay confirmation it becomes "sent" and de-duplicates against the received copy.
- [ ] On failure/timeout it shows "failed" with retry.
- [ ] No duplicate bubbles when the real event arrives.

## 📜 Notes
- Size S, risk Low. No dependencies. **Do first.**
- Build in `src/hooks/useChat.ts` as a transport-agnostic layer so it carries from the current chat into the Nostr client.

## 📚 Resources
- `src/hooks/useChat.ts`, `src/components/Admin/Messages/LawyerMessages.tsx`, `src/components/Client/Calendar/calendar.tsx`
```

---

## T2 - IndexedDB read cache (do first, parallel with T1)

```md
# Add an IndexedDB read cache for instant, offline messages

## 💡 Story
We need recent messages to load instantly and be readable offline, so opening a conversation never waits on the network. (Serves the speed priority; transport-agnostic.)

## 🛠️ Acceptance Criteria
- [ ] Messages persist in IndexedDB and render before any network/relay fetch.
- [ ] Cache updates as new events arrive and survives app restarts and VD WebView reloads.
- [ ] Cache is scoped per user and cleared on logout.
- [ ] Works identically in the browser and inside the VD WebView.

## 📜 Notes
- Size M, risk Low-Med. No dependencies. **Do first (parallel with optimistic UI).**
- Use `idb`/`dexie` (or `@nostr-dev-kit/ndk-cache-dexie` if standardizing on NDK) - new dependency.
- Decision: the cache is **plaintext IndexedDB for the MVP** (the nsec is already plaintext in localStorage, so encrypting only the cache is marginal). Mitigate now: clear cache on logout, cap retention. At-rest hardening is tracked in T8 (post-MVP).

## 📚 Resources
- `src/hooks/useChat.ts`; IndexedDB libs (idb/dexie); NDK Dexie cache adapter
```

---

## T5 - NIP-17 gift-wrapped DMs (keystone)

```md
# Implement NIP-17 gift-wrapped private DMs (replace the current chat transport)

## 💡 Story
We need private, end-to-end-encrypted messages over Nostr that hide who is talking to whom, so attorney-client chats are confidential at the protocol level. This is the core Nostr messaging that the UI runs on.

## 🛠️ Acceptance Criteria
- [ ] Messages use NIP-17 (kind 14 → seal kind 13 → gift wrap kind 1059) with NIP-44 + NIP-59.
- [ ] Send publishes to the recipient's kind-10050 DM relays; receive subscribes and decrypts correctly.
- [ ] Sender identity and content are hidden in the gift wrap; NIP-44 spec padding is used (no double-padding).
- [ ] The chat UI (LawyerMessages, calendar panel) and booking/payment notifications send/receive via NIP-17.

## 📜 Notes
- Size M-L, risk Med. Keystone for all Nostr chat. Depends on D1/D2.
- Use nostr-tools nip44/nip59 (and nip17 if present) for crypto; NDK for relay I/O. Reuse `accountInfo.nsec`, `nip19`, `NostrStates`.
- Folds in the attorney's separate "NIP-44 payload padding" item.

## 📚 Resources
- NIP-17 https://nips.nostr.com/17 ; NIP-44 https://nips.nostr.com/44 ; NIP-59 https://nips.nostr.com/59 ; kind 10050
- Reference: deleted `senddm.ts`/`receivedm.ts` (git history)
```

---

## T3 - Persistent relay connections + smart reconnection

```md
# Keep persistent relay connections with smart reconnection

## 💡 Story
We need stable, always-ready relay connections with intelligent reconnection, so messages send and arrive in real time without users noticing dropped connections. (Speed.)

## 🛠️ Acceptance Criteria
- [ ] Relay connections stay open while chat is active (no per-action reconnect).
- [ ] Dropped connections auto-reconnect with exponential backoff and health checks.
- [ ] Connection state is shown in the UI (connected / reconnecting).
- [ ] Sends queued during an outage flush on reconnect with no loss or duplicates.

## 📜 Notes
- Size M, risk Med. Depends on NIP-17 core. Largely provided by NDK's pool; otherwise wrap nostr-tools SimplePool.

## 📚 Resources
- NDK relay pool docs; NIP-01 https://nips.nostr.com/1
```

---

## T4 - Relay selection by latency (NIP-65)

```md
# Select relays by latency using NIP-65 relay lists

## 💡 Story
We need to read/write via the fastest reachable relays for each participant, so real-time speed is maximized while respecting where each user publishes and receives DMs. (Speed.)

## 🛠️ Acceptance Criteria
- [ ] Resolve each user's relays via NIP-65 (kind 10002) and DM relays via kind 10050.
- [ ] Score relays by measured latency/reachability.
- [ ] Sending and subscribing prefer top-scoring relays with fallback.
- [ ] Scores refresh periodically; unreachable relays are de-prioritized.

## 📜 Notes
- Size M, risk Med. Depends on persistent connections (and NIP-17 for the 10050 DM-relay handling).
- Reuse `NostrUtilsMan.ts` (already publishes kind 10002) and `NostrStates`. NDK's outbox model can do most of this.

## 📚 Resources
- NIP-65 https://nips.nostr.com/65 ; kind 10050 ; `src/components/Utils/NostrUtilsMan.ts`, `src/components/States/NostrStates.tsx`
```

---

## T7 - Cut over and retire the old chat

```md
# Cut over to Nostr chat and retire the WebSocket + Postgres chat

## 💡 Story
We need to switch the chat UI onto the Nostr client and remove the now-unused WebSocket + Postgres chat, so there is one chat system and no dead code or secrets left behind.

## 🛠️ Acceptance Criteria
- [ ] UI (LawyerMessages, calendar panel, booking notifications) runs entirely on the Nostr client.
- [ ] Backend chat removed: websockets/chat.rs, api/chat.rs, message_crypto.rs, main.rs wiring, conversations/chat_messages tables (migration 006 + dump.sql), `.sqlx` regenerated.
- [ ] `CHAT_ENCRYPTION_KEY` removed from .env/.env.test/docker-compose/ci; `chatSocket.ts` and `CHAT_WS_URL` removed.
- [ ] Backend builds, tsc passes, Newman/integration suite green.

## 📜 Notes
- Size M, risk Med. Depends on NIP-17 + reliability tickets shipping and being verified behind a flag first.
- Keep Nostr identity/profiles and Postgres for non-chat features.

## 📚 Resources
- Files listed in the plan's migration section; `docs/chat-architecture-decision.md`
```

---

## T6 - Research task: Double Ratchet over Nostr (parallel)

```md
# Research task: assess Double Ratchet (forward secrecy) over Nostr

## 💡 Story
We need to know whether to add Double Ratchet forward secrecy on top of NIP-44, so we can build/wait/choose an alternative before sinking time into a hard, non-standard crypto feature.

## 🛠️ Acceptance Criteria
- [ ] Document NIP-104 status (unmerged proposal).
- [ ] Evaluate `mmalmi/nostr-double-ratchet` (maturity, interop, license).
- [ ] Evaluate the MLS-over-Nostr alternative (NIP-EE).
- [ ] Deliver a recommendation (build now / wait / adopt MLS) with effort and risk.

## 📜 Notes
- A short, time-boxed research task (about 2-3 days), not a build. Highest uncertainty. Its findings feed a future build ticket.
- NIP-44 alone has no forward secrecy; Double Ratchet adds it but is research-grade on Nostr today.

## 📚 Resources
- https://github.com/nostr-protocol/nips/pull/1206 ; https://github.com/mmalmi/nostr-double-ratchet ; https://nips.nostr.com/ee
```

---

## T8 - Harden on-device secret storage + encrypt the cache (post-MVP)

```md
# Harden on-device secret storage and encrypt the local message cache

## 💡 Story
We need the private key (nsec) and the local message cache protected at rest on the device, so a lost, stolen, or shared device does not expose the user's key or privileged messages. Today the nsec is in plaintext localStorage and the message cache is plaintext IndexedDB.

## 🛠️ Acceptance Criteria
- [ ] Move the nsec out of plaintext localStorage into protected storage (Tauri Stronghold / OS keychain when running native in VD; a passphrase-derived key on the plain web).
- [ ] Encrypt the IndexedDB message cache with a key bound to that protected storage.
- [ ] Define logout wipe and key-rotation behavior.
- [ ] Document the resulting threat model (what device-theft, XSS, and shared-device scenarios are/aren't covered).

## 📜 Notes
- Size L, risk Med. **Post-MVP.** Depends on T2 (cache exists) and is best done when the chat goes native in VD (OS-level secure storage available).
- Encrypting the cache before the nsec is hardened is mostly theater (device compromise already exposes the nsec), so do both together.
- Web-only protection is limited (a WebCrypto non-extractable key defends against XSS reading raw data, not device theft).

## 📚 Resources
- WebCrypto SubtleCrypto; Tauri Stronghold plugin; `src/components/Utils/AuthContext.ts` (current nsec storage)
```
