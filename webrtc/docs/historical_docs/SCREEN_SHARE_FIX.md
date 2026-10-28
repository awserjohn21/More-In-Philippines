# ⚖️ Screen Share Late-Joiner Fix

## 👨‍⚖️ For the Attorney (Plain English)

**MoreInLaw - Online's video conference is used to conduct legal consultations — where a lawyer may share their screen to walk a client through a contract, evidence, or document.** Reliability in those moments is non-negotiable. A client who cannot see what is being presented will lose trust in the platform and, by extension, the firm.

### 🔴 What Was Broken

When an attorney or client joined a video session **after** screen sharing had already started, they could not see the shared content. The presenter's camera feed appeared instead — or nothing at all. The only workaround was for the presenter to stop sharing and start again, interrupting the flow of the consultation.

This was not a minor glitch. It meant that **a client arriving slightly late to a consultation would miss whatever was on screen** until the lawyer noticed and restarted the share.

### ✅ What Was Fixed

Two separate problems were identified and repaired:

1. **The room had no memory of what was being shared.** When a new participant joined, the system had no record that a screen share was in progress — so it never told the newcomer to look at it. Now the server keeps a live record of who is sharing and hands that information to anyone who joins mid-session, instantly.

2. **Two connection attempts were colliding.** When a new person joins, both they and the existing presenter reach out to each other at the same moment to establish a video link. One of those simultaneous connections was accidentally delivering the presenter's camera feed instead of the screen share — and whichever connection arrived last would override the correct one. Now, both connections are guaranteed to carry the screen content, so the outcome is always correct regardless of timing.

### 🎯 Business Impact

- Clients joining consultations mid-session **immediately see the shared screen** — no interruption, no awkward restart.
- Presentation continuity is preserved for **contract reviews, document walkthroughs, and evidence presentations**.
- The fix is fully backward-compatible — existing sessions, recordings, and other features are unaffected.

---

## 🛠️ Technical Summary (for developers)

### Root Cause 1 — Race condition on simultaneous PeerJS calls

When peer B joins a room where peer A is sharing:

- The backend sends B a `new-user` message for each existing peer → B calls A via `callPeerIfReady`
- The backend sends A a `new-user` message for B → A calls B via `callPeerIfReady`

Both outgoing calls proceed concurrently before either side's `peer.connections` map has registered the other. The duplicate-connection guard (`connections.includes(peerId)`) cannot fire in time.

B receives **two separate streams from A**:

| Direction | What A sends | What B receives |
|-----------|-------------|-----------------|
| A → B (`callPeerIfReady`, screen stream) | screen track | screen ✓ |
| B → A (B initiates, A answers with `localStreamRef`) | camera track | **camera ✗** |

`attachStream` is called twice for peer A on B's side; the last write to `streamRegistryRef` wins. When the camera stream wins, B sees camera in the spotlight.

**Fix:** In `peer.on("call", ...)`, when A (the sharer) answers an incoming call, answer with the screen track when `screenTrackRef.current` is non-null:

```typescript
call.answer(
  screenTrackRef.current
    ? new MediaStream([screenTrackRef.current, ...(localStreamRef.current?.getAudioTracks() ?? [])])
    : (localStreamRef.current ?? new MediaStream())
);
```

Now both call directions deliver the screen stream to B — the race still exists but both outcomes are correct.

### Root Cause 2 — Server held no screen share state; late joiners missed the signal

`WebSocketManager` had no per-room screen share state. The `ScreenShareBroadcast` handler broadcast and immediately discarded the event. A late joiner's `RegisterSession` path sent `room-participants` and `new-user` per-peer but nothing about an active share.

The workaround — the sharer re-sending `screen-share-start` on every `new-user` event — was fragile: it depended on the sharer's stale WebSocket closure firing at exactly the right moment.

**Fix:** Add a `screen_shares: HashMap<room_id, raw_json>` field to `WebSocketManager`. On `screen-share-start` store the event; on `screen-share-stop` remove it. In `RegisterSession`, after sending `new-user` messages to the joiner, replay the stored event:

```rust
if let Some(content) = screen_shares.get(&room_id) {
    msg.addr.try_send(WebRTCMessage { content: content.clone(), ... });
}
```

The client's `screen-share-start` handler reads `from` from the JSON and calls `setSpotlightPeerId(from)`, switching to spotlight layout before any WebRTC call is established. When the stream arrives, `attachVideoRef` finds the spotlight element already mounted and the `streamRegistryRef` entry is set immediately. ✓

---

## 🧠 Programming Concepts Involved

| Concept | Where it appeared |
|---------|------------------|
| 🏁 **Race condition** | Two peers calling each other simultaneously; non-deterministic last-write-wins on the stream registry |
| 📼 **Event replay / state cache** | Server stores the last `screen-share-start` event per room and replays it to late joiners — analogous to Kafka consumer offset replay or Redux state rehydration |
| 🗂️ **HashMap (key-value store)** | `screen_shares: HashMap<String, String>` in Rust; `streamRegistryRef: Map<peerId, MediaStream>` in the browser |
| 📡 **Pub/Sub broadcasting** | WebSocket message fan-out to all room peers via the `ScreenShareBroadcast` actor message |
| 🎞️ **MediaStream composition** | Constructing a new `MediaStream` from tracks sourced from different capture contexts (screen video + microphone audio) |
| 🔒 **Stale closure / ref stability** | React `useRef` objects used instead of plain variables so async callbacks always read current values despite being captured in closures from an earlier render cycle |
| 🎭 **Actor model** | Rust backend uses Actix actors (`WebSocketManager`, `WebSocketSession`) communicating via typed messages — `ScreenShareBroadcast` and `RegisterSession` are actor messages |
