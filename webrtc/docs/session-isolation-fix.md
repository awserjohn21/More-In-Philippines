# Session Isolation Fix (Stage 6 Phase 0b)

**Status**: ⏳ Planned, not started. Security fix, independent of the UI/UX redesign. Blocks Stage 6 Phase 4 (documents).

## The bug

**User-confirmed symptom**: chat history survives across sessions in the same room. A lawyer ends a session, rejoins from the dashboard, and the previous consultation's chat is still there.

**Required behavior**: ending a session must make the next join a genuinely new session — no chat, no documents carried over.

## Root cause

Three independent mechanisms each fail to stop the leak:

1. **`clearYjsContent` is Quill-only, by construction — the main cause.** It does fire on end-session (`handleEndCall` → `doNavigate()` → `clearYjsContent()`), but `registerClearYjsContent` is called by `QuillEditor` with `ydoc.getText("quill")`, so it only deletes the Quill `Y.Text`. Chat is a completely separate `Y.Doc` with its own provider and its own `Y.Array` (`Chat.tsx:61`), and nothing in the codebase ever deletes from it. Ending a session clears the document and leaves the chat wholly intact.

2. **The Yjs server never evicts the doc.** There's no `YPERSISTENCE`, so `persistence === null`, so `doc.destroy()`/`docs.delete()` in `closeConn` (`y-websocket/bin/utils.js`) are unreachable. The array stays in server memory for the process lifetime.

3. **The `joinedAt` display filter does not reset on rejoin.** `Chat.tsx` filters with `m.id >= joinedAtRef.current`, where `joinedAt` is read from `sessionStorage['chat-joined-{room}']` and set once, then reused forever. Rejoining from the dashboard is SPA navigation, so `sessionStorage` survives and the *original* join timestamp is restored — every previous-session message still passes the filter.

**Nuance**: in a *fresh tab*, `joinedAt` resets to now and old messages are filtered out of view — so the bug can look fixed. The data is still on the server and still syncs. **That's a display mask, not deletion**, and it doesn't satisfy the "deleted when the session ends" requirement. Any fix must remove the data, not hide it.

## The fix: room ≠ session

The room stays the lawyer's persistent address; a *session* is an instance within it, identified by a monotonically increasing **session epoch**. All Yjs doc names become `${room}-${epoch}` instead of `${room}`.

### Session lifecycle

The room already has two distinct host actions, and the fix must preserve the difference (user requirement): **"Leave Call" is temporary, "End Session" is final.**

Verified in `websockets/video_conference.rs`: the temporary-absence model already exists and works. On host departure the manager clears `host_peers` and broadcasts `host-left`; clients render the existing "Your lawyer has temporarily stepped out" banner. When the host rejoins, the `is_admin` join path broadcasts `host-joined` and the banner clears. This logic lives in `UnregisterSession`, fired from the actor's `stopping()` — so explicit Leave, tab close, crash, and network drop all take the identical path. The grace window covers every departure uniformly.

| Event | Presence (already implemented) | Session/epoch (to add) |
|---|---|---|
| Host **Leave Call** / tab close / crash | `host_peers.remove`, broadcast `host-left`, clients wait | **No epoch bump** — session stays alive, chat + documents retained |
| Host **rejoins within the window** | broadcast `host-joined`, banner dismissed | Same epoch → history intact (desired) |
| Host **End Session** (host-authorised) | broadcast `session-ended`, room removed | **Bump epoch** → next join is a clean session |
| Host absent **beyond the grace window** | *(nothing today)* | **Bump epoch + broadcast `session-ended`** so waiting clients get the end card instead of waiting forever |
| Room empties entirely | room removed from the in-memory map | Start the same clock; expire on the same window, so a session cannot resume days later with old chat |

### What this adds

A `host_absent_since: HashMap<room_id, Instant>` in `WebSocketManager`, set when `was_host` departs and cleared on host rejoin, plus a periodic sweep that expires rooms past the window — mirroring the existing `ticket_sla_worker` polling pattern rather than inventing a new mechanism.

**Policy decision needed from the user**: window length via an env var following the repo's convention (`SLA_URGENT_AGE_SECS`, `INVITE_TOKEN_TTL_HOURS`) — **`SESSION_HOST_GRACE_SECS`**, suggested default 300 (5 minutes). This is a real product decision about how long a client should be asked to wait, not something to pick silently.

Two complementary parts — **both are needed; either alone is insufficient**:

1. **Epoch-scoped doc names.** Guarantees a new session starts clean even if stale docs are still resident in the Yjs server's memory.
2. **Evict Yjs docs when the last connection closes** — a targeted patch to `yjs-server.cjs` (27 lines today). This fixes the actual root cause (`doc.destroy()`/`docs.delete()` unreachable when `persistence === null`) and stops unbounded memory growth. Part 1 alone leaks a doc per session, forever.

## Implementation plan

Follows the repo's migration/sqlx sequencing rule (CLAUDE.md): write migration → apply to dev DB → write `sqlx::query!` code → `cargo sqlx prepare`.

1. **Migration** under `db/migrations/`, idempotent per house style:
   ```sql
   ALTER TABLE rooms ADD COLUMN IF NOT EXISTS session_epoch integer NOT NULL DEFAULT 1;
   ```
   Rooms are keyed by integer `room_id` (confirmed — `adjust_room_presence` does `WHERE room_id = $2` via `parse_room_id`).

2. **Bump on end-session**: in the `EndSession` handler (`websockets/video_conference.rs:697`), after the existing `session-ended` broadcast:
   ```sql
   UPDATE rooms SET session_epoch = session_epoch + 1 WHERE room_id = $1
   ```
   The handler is already host-authorised (`host_peers` check, rejects non-hosts) — no new authorization surface introduced.

3. **Read on entry**: extend the existing `GET /ws/rooms/{room_id}/occupancy` response with `session_epoch` — it's already fetched before the room renders (`fetchRoomUserCount`, gated by `isCheckingCapacity`), so no new round trip. **Watch out**: that fetch is currently **skipped for `role === "admin"`** (the lawyer never runs the capacity check), so the epoch fetch must be made unconditional across both roles.

4. **Frontend**: thread the epoch from `SessionPage` into `QuillEditor` (`:32`) and `Chat` (`:61`) as the provider doc name. The `chat-joined-${room}` `sessionStorage` key becomes epoch-scoped or is dropped outright — with a fresh doc per session there's no longer any old message to filter.

5. **Fail closed.** If the epoch can't be fetched, **refuse room entry with an error** rather than falling back to a bare `${room}` doc name. A silent fallback would silently reinstate the exact cross-client leak this fixes. This is a confidentiality control, not a convenience feature.

## Verification plan

Two browser profiles, same lawyer's room:
1. Exchange chat, host ends session, both rejoin, confirm the thread is empty.
2. Repeat with the tab closed *without* clicking Leave (the path where `clearYjsContent` never fires).
3. Confirm a mid-session join still syncs correctly for a participant arriving late, since that shares the same doc-naming path.

This requires two live browser sessions and cannot be verified in a headless/no-browser environment.

## Open questions before implementation starts

- **`SESSION_HOST_GRACE_SECS` value** — needs a real number from the user (suggested default: 300).
- **Interaction with the incoming `main` rebase**: `main`'s new `VideoConference.tsx` mobile-reliability pass (reconnect-with-backoff, `mediaLinkError`, knock-retry) touches the same presence/reconnect machinery this fix builds on (`websockets/video_conference.rs`, `host_peers`, `UnregisterSession`). Re-read that code once the rebase lands before starting this fix — the exact shape of `host_absent_since` bookkeeping may need to account for whatever `main` already changed there.
