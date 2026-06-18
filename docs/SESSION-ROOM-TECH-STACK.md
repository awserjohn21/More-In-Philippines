# Session Room — Tech Stack Explained

This document explains how the video conference session room works in Auto Drafter:
what runs where, what each piece does, and how video, audio, and chat actually travel
between a lawyer and a client.

---

## The Four Processes

When a session is active, four separate server processes are running. None of them
carry video or audio — that goes directly between the two browsers.

```
┌─────────────────────────────────────────────────────┐
│  BROWSER (Lawyer)          BROWSER (Client)          │
│  React app (Vite)          React app (Vite)          │
│  WebRTC built into         WebRTC built into         │
│  the browser itself        the browser itself        │
└────────┬───────────────────────────┬────────────────┘
         │                           │
         │  video/audio goes DIRECTLY between browsers
         │  ←————————————————————————→
         │
         ├──── signaling only ──────→ PeerJS server     (port 9000)
         │                            "introduce them, then leave"
         │
         ├──── chat + editor ───────→ Yjs WebSocket     (port 1234)
         │                            "relay messages, store nothing"
         │
         └──── login / API ─────────→ Rust server       (port 6969)
                                       "auth, user data, everything else"
```

---

## What Each Piece Does

### 1. React App (port 5173)

This is the UI that loads in the browser. Once downloaded to the user's device, it runs
entirely on their own machine — no server is executing it. It is just HTML, CSS, and
JavaScript living in the browser tab.

**Code location:** `webrtc/src/`

---

### 2. WebRTC (built into the browser — not installed by us)

WebRTC is not a library we added. It is a feature baked into every modern browser
(Chrome, Firefox, Edge, Safari) the same way browsers can play audio or show images.

When the lawyer and client need to connect, the browser's built-in WebRTC takes their
video camera feed and microphone and sends it directly to the other person's browser.
Our code simply tells the browser "start a connection with this person." The browser
does all the work.

**Nothing passes through our servers.** Not a single frame of video, not a millisecond
of audio.

**Code location:** `webrtc/src/components/Video/VideoConference.tsx`

---

### 3. PeerJS Server (port 9000)

WebRTC requires both browsers to know each other's network address before they can
connect directly. PeerJS is the matchmaker that handles this introduction.

How it works:
1. Lawyer's browser connects to PeerJS and gets an ID (e.g. `abc-123`)
2. Client's browser connects to PeerJS and is told "abc-123 is in this room"
3. The two browsers exchange connection details through PeerJS
4. Direct connection opens — PeerJS steps away and carries nothing further

PeerJS carries **zero video and zero audio** at any point. It is only needed for the
initial handshake and for reconnecting if the connection drops.

**Config:** `webrtc/src/config/api.ts` → `PEER_CONFIG` (defaults to `localhost:9000`)

---

### 4. Yjs WebSocket Server (port 1234)

This is the shared whiteboard for the chat sidebar and the document editor (Quill).

How it works:
- When the lawyer types a chat message, their browser pushes it to the Yjs server
- The Yjs server instantly relays it to every other browser in the same room
- When the client replies, same thing in reverse
- Nothing is saved to a database — when everyone closes the session, messages are gone

The Rust server never sees these messages. Chat and editor state are session-only,
live in browser memory, and are relayed through Yjs alone.

**Config:** `webrtc/src/config/api.ts` → `WS_URL_YJS` (defaults to `ws://localhost:1234`)  
**Code location:** `webrtc/src/components/Chat/Chat.tsx`, `webrtc/src/components/Chat/AiChat.tsx`

---

### 5. Rust Server (port 6969)

This is the main backend. It handles everything outside of the session room: login,
user accounts, lawyer profiles, appointment bookings, document screening, the presence
indicator (who is online), and all API calls.

During an active video session it is mostly idle. The session runs in the other three
processes. The Rust server only handles the presence WebSocket (showing who is currently
in the room) and any API calls the UI makes during the session.

**Config:** `webrtc/src/config/api.ts` → `API_URL` (defaults to `http://localhost:6969`)  
**Code location:** `webrtc/src-rust/`

---

## Current Setup (Local / Same WiFi)

All four processes run on the dev machine at `192.168.1.144`. The lawyer and client
browsers connect to that IP to load the app and reach PeerJS and Yjs. But video and
audio never pass through that machine — they travel directly from one laptop to the
other through the WiFi router.

```
Lawyer laptop  ←——— video/audio directly over WiFi ———→  Client laptop
       ↓                                                         ↓
  connects to 192.168.1.144:9000  (PeerJS — handshake only)
  connects to 192.168.1.144:1234  (Yjs — chat only)
  connects to 192.168.1.144:6969  (Rust — login/API only)
```

---

## What Changes for Production (GCP)

Right now all four processes point to `localhost` or a LAN IP. For production:

| Process | What needs to change |
|---------|---------------------|
| React app | Build and serve from GCP (or CDN) |
| PeerJS server | Deploy with a public domain/IP — required for cross-network connections |
| Yjs server | Deploy with a public domain/IP — required for cross-network chat |
| Rust server | Already the most production-ready; has HTTPS, auth, database connection |

Video and audio remain peer-to-peer in production — GCP does not carry them, so there
are no video bandwidth costs on the GCP bill.

