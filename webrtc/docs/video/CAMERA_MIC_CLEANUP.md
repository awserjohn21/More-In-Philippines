# Camera & Microphone Cleanup

This document describes the fix for the bug where the browser’s camera and microphone stayed “on” (recording indicator and “page is accessing camera/microphone”) after ending a call or leaving a session.

---

## The problem

- After clicking **End Call** or navigating away (e.g. to the home page), the webcam light and browser’s camera/mic indicator stayed on.
- The page was no longer using the devices, but the underlying media tracks were never stopped, so the browser kept the devices active.

---

## Why it happened

### 1. Refs not shared correctly

- **VideoConference** (where the stream is created) used **local** `useRef` for `peerRef` and `socketRef`.
- **RoomUtils**’s `handleEndCall` used **store** refs from `useCallTypes()`.
- The store’s `peerRef` was `null` and `socketRef.current` was never set by VideoConference, so End Call was not closing the real Peer or WebSocket. The stream was in the store’s `localStreamRef`, but closing connections and stopping media weren’t fully aligned.

### 2. React Strict Mode and orphaned streams

In development, React **double-mounts** components (mount → unmount → remount). That led to:

1. First mount: `getUserMedia()` starts (async).
2. Unmount: cleanup runs while the stream ref is still `null` (getUserMedia not finished), so **no tracks are stopped**.
3. Remount: a **second** `getUserMedia()` runs.
4. First `getUserMedia` resolves → sets `localStreamRef.current = stream1`.
5. Second `getUserMedia` resolves → sets `localStreamRef.current = stream2`, **overwriting** the ref.
6. **Stream1** is never stopped; its tracks keep the camera/mic active.

So one “orphaned” stream could keep the devices on even after leaving the session.

### 3. No single place to stop media

Stopping the stream was spread across RoomUtils and VideoConference, and the store ref wasn’t always cleared in a consistent way, so some code paths could leave tracks running.

---

## What was changed

### 1. Shared refs for Peer and WebSocket

**File: `src/components/States/GlobalTypes.tsx`**

- `peerRef` was changed from `null` to a ref-like object `{ current: null }` so both VideoConference and RoomUtils use the **same** ref.
- VideoConference now uses the **store’s** `peerRef` and `socketRef` (from `useCallTypes()`), so when the user clicks End Call, RoomUtils closes the same Peer and WebSocket that VideoConference created.

### 2. Central “stop all local media” helper

**File: `src/components/Utils/MediaTrackUtils.ts` (new)**

- **`stopAllLocalMediaTracks()`**
  - Reads the current stream from the store: `useCallTypes.getState().localStreamRef.current`.
  - Stops every track on that stream: `stream.getTracks().forEach(track => track.stop())`.
  - Clears the store ref: `localStreamRef.current = null`.

This is the **canonical** path for stopping local camera/mic and clearing the store ref, and
both End Call and VideoConference cleanup use it. It is **not the only** place tracks get
stopped — `VideoConference.tsx` alone holds a dozen direct `track.stop()` calls for things
this helper does not know about: the raw pre-DSP capture, the screen-share video and audio
tracks, and superseded streams during re-acquisition. Treat this as "where the store's
stream is released", not as an inventory of every stop.

### 3. VideoConference: stop before starting, and on unmount

**File: `src/components/Video/VideoConference.tsx`**

- **Start of `useEffect`:**  
  Call `stopAllLocalMediaTracks()` **before** creating a new WebSocket/Peer or calling `getUserMedia`.  
  So any stream left from a previous run (e.g. Strict Mode) is stopped before we get a new one.

- **When `getUserMedia` resolves:**  
  Before setting `localStreamRef.current = newStream`, if there is already a stream in the ref, stop all its tracks.  
  That way we never overwrite the ref with a new stream and leave the old one running (avoids orphaned streams when two `getUserMedia` calls resolve).

- **Cleanup (return of `useEffect`):**  
  Call `stopAllLocalMediaTracks()` on unmount.  
  So whenever the user leaves the session (End Call or navigation), the component cleanup always releases camera/mic.

### 4. `handleEndCall` no longer stops media itself

**File: `src/components/Utils/RoomUtils.ts`**

- **`handleEndCall`** does **not** call `stopAllLocalMediaTracks()`. There's an explicit comment
  in the code explaining why: media teardown (including the raw `getUserMedia` stream held by
  the audio pipeline) happens in **VideoConference's unmount cleanup** instead. Calling
  `stopAllLocalMediaTracks()` from `handleEndCall` would only stop the processed stream and leave
  the raw capture alive — keeping the hardware camera/mic LED on and blocking the next
  `getUserMedia` call when the lawyer rejoins.
- Ending a call still relies on the same unmount cleanup path described in "VideoConference:
  stop before starting, and on unmount" above — `handleEndCall` closes the store's `peerRef` and
  `socketRef` (which are now the same instances VideoConference uses), cleans up the UI, and
  navigates away, and it's that navigation/unmount which triggers `stopAllLocalMediaTracks()`.

---

## Flow after the fix

1. **User clicks End Call**
   - `handleEndCall` runs: closes Peer and WebSocket (from store), cleans up the UI, resets state,
     then calls `leaveRoom` and navigates away. It does **not** call `stopAllLocalMediaTracks()`
     itself.
   - The navigation unmounts VideoConference, whose cleanup runs `stopAllLocalMediaTracks()` →
     stops every track in the store's stream and clears the ref → camera/mic turn off.

2. **User navigates away without End Call (e.g. back button or link to home)**
   - Session page unmounts → VideoConference unmounts.
   - `useEffect` cleanup runs → `stopAllLocalMediaTracks()` runs → same stop-and-clear as above → camera/mic turn off.
   - So **back button** and **End Call** both release the camera/mic via the same VideoConference
     unmount path; only End Call additionally closes Peer/WebSocket and calls `leaveRoom` before
     navigating.

3. **Strict Mode double-mount**
   - First run: `stopAllLocalMediaTracks()` (no stream yet), then `getUserMedia` starts.
   - Unmount: cleanup runs; if a stream was set, it’s stopped.
   - Second run: `stopAllLocalMediaTracks()` again (clears any leftover), then new `getUserMedia`.
   - When the **first** `getUserMedia` resolves later, we now stop any existing stream in the ref before assigning the new one, so no orphaned stream keeps the camera on.

---

## Will this still work in a peer-to-peer environment?

**Yes.** This fix is about **releasing the local camera and microphone on the user’s own device**. It does not depend on how the media is sent to others.

- **Local tracks:**  
  `getUserMedia()` gives you a `MediaStream` with tracks (video/audio). Those tracks are **local**. Stopping them with `track.stop()` stops capture on **this** device and turns off the local camera/mic indicator.

- **Peer-to-peer (e.g. PeerJS/WebRTC):**  
  The same local stream is typically sent to peers over peer connections. When you stop the **local** tracks:
  - On **your** side: camera and mic are released; the browser stops the “page is using camera/microphone” state.
  - On **peers’** side: they will see the stream/track end (e.g. “track ended” or no more frames). That’s normal when someone leaves or mutes.

So:

- **Stopping local tracks** = local cleanup only. It works the same whether you use a server (e.g. SFU) or **peer-to-peer**. The fix does not assume a central server; it only assumes you have a local `MediaStream` stored in the app (e.g. in the store) and that you want to release it when the user ends the call or leaves the page.
- **Peer-to-peer** only changes how the stream is **sent** to others; it does not change how you **stop** the stream on the current device.

As long as you keep using:
- one shared place for the local stream (e.g. `localStreamRef` in the store), and  
- `stopAllLocalMediaTracks()` (or equivalent: stop all tracks + clear ref) on End Call and on unmount,

the camera/mic will release correctly in both server-based and peer-to-peer setups.
