# LAN Testing Guide — Video Conference on Local Network

This guide explains how to run MIL - Online so that a lawyer on this development machine and a
client on another device (phone, tablet, laptop) on the same WiFi can test the video conference
session together.

---

## Machine Reference

| Role | Address |
|------|---------|
| This laptop (dev machine) | `192.168.1.144` |
| Remote PostgreSQL database | `192.168.1.74` |

---

## Two Modes: Solo Dev vs LAN Testing

### Mode 1 — Solo development (just you, this machine)

Use this `.env` when you are coding and testing alone. All services run on localhost. HTTPS uses
the self-signed cert that already covers `localhost`.

```env
DATABASE_URL=postgres://auto_admin:<password>@192.168.1.74:5432/auto_db
JWT_SECRET=<secret>
AUTODRAFTER_SECRET=<secret>
USE_HTTPS=true

VITE_API_URL=https://localhost:6969
VITE_WS_URL_PRESENCE=https://localhost:6969
VITE_WS_URL_QUILL=https://localhost:1234
VITE_WS_URL_PEER=https://localhost:9000/peerjs
VITE_PAYWALL_SERVER_URL=https://localhost:8084
```

Start services:

```bash
# Terminal 1
cd webrtc && npm run dev       # Vite + Yjs + PeerJS

# Terminal 2
cd webrtc/src-rust && cargo run --release   # Backend
```

Access at: **`https://localhost:5173`**

---

### Mode 2 — LAN testing (lawyer on this machine + client on another device)

Use this `.env` when another device on the same WiFi needs to join a session. All `localhost`
references change to the LAN IP of this machine (`192.168.1.144`). `DATABASE_URL` stays
pointing to the remote DB at `192.168.1.74` — **do not change that line**.

```env
DATABASE_URL=postgres://auto_admin:<password>@192.168.1.74:5432/auto_db
JWT_SECRET=<secret>
AUTODRAFTER_SECRET=<secret>
USE_HTTPS=true

VITE_API_URL=https://192.168.1.144:6969
VITE_WS_URL_PRESENCE=https://192.168.1.144:6969
VITE_WS_URL_QUILL=https://192.168.1.144:1234
VITE_WS_URL_PEER=https://192.168.1.144:9000/peerjs
VITE_PAYWALL_SERVER_URL=https://192.168.1.144:8084
```

Start services (build first for fast mobile loading):

```bash
# Build the frontend bundle once (repeat after code changes)
cd webrtc && npm run build

# Terminal 1 — fast bundled frontend + Yjs WSS + PeerJS TLS
cd webrtc && npm run lan

# Terminal 2 — backend (rebuild required after .env or CORS changes)
cd webrtc/src-rust && cargo run --release
```

Lawyer accesses: **`https://192.168.1.144:5173`** (or `https://localhost:5173`)
Client device accesses: **`https://192.168.1.144:5173`**

---

## Why HTTPS Is Required (and Why This Was Tricky)

Browsers require a **secure context** (HTTPS or `localhost`) before they grant access to the
camera and microphone via `getUserMedia`. This is a hard browser security rule — there is no
setting to disable it on mobile.

### What we tried first (and why it failed)

1. **Plain HTTP** (`http://192.168.1.144:5173`) — The app loaded and the session page opened.
   But camera and microphone were completely blocked on Android and iOS. The browser silently
   returned `undefined` for `navigator.mediaDevices` and denied all permission prompts.

2. **`localhost` self-signed cert served over the LAN IP** — The existing cert
   (`localhost+2.pem`) only listed `localhost`, `127.0.0.1`, and `::1` as valid names.
   Browsers rejected it for `192.168.1.144` with a certificate error.

### The solution: mkcert cert that covers the LAN IP

[mkcert](https://github.com/FiloSottile/mkcert) is a tool that creates locally-trusted
certificates signed by a local CA it manages. The fix was to regenerate the cert to include
the LAN IP as a valid Subject Alternative Name (SAN):

```bash
cd webrtc
mkcert -cert-file localhost+2.pem -key-file localhost+2-key.pem \
  192.168.1.144 localhost 127.0.0.1
```

This overwrites the old cert files in-place, so the Rust backend and Yjs server (which
reference `../localhost+2.pem` by filename) continue to work without any path changes.

### One-time Android setup: install the mkcert CA

The new cert is signed by a local CA that the mobile browser does not know about. The mobile
must be told to trust it once.

**Step 1 — Serve the CA cert on the network:**

```bash
cp ~/.local/share/mkcert/rootCA.pem ~/.local/share/mkcert/rootCA.crt
python3 -m http.server 8888 --directory ~/.local/share/mkcert
```

**Step 2 — On the Android device:**

1. Open Chrome → go to `http://192.168.1.144:8888/rootCA.crt`
2. The file downloads. Chrome may offer to install it automatically.
3. If not: Settings → Security → Encryption & credentials → Install a certificate → CA certificate → select `rootCA.crt`
4. Name it (e.g. "MIL - Online Dev") and confirm.

**Step 3 — iOS (if needed):**

1. Open Safari → go to `http://192.168.1.144:8888/rootCA.crt`
2. Settings → General → VPN & Device Management → install the profile
3. Settings → General → About → Certificate Trust Settings → enable the mkcert CA

After this one-time step the certificate is trusted forever on that device (until you
uninstall the CA or reset the device).

---

## Service Architecture

Four services run concurrently. Each must be reachable from the visiting device.

| Service | Port | Protocol | Started by |
|---------|------|----------|------------|
| Vite frontend | 5173 | HTTPS | `npm run dev` or `npm run lan` |
| Actix backend (API + WS presence) | 6969 | HTTPS | `cargo run --release` |
| Yjs WebSocket (collaborative editor + chat) | 1234 | WSS | `npm run yjs` (via `yjs-server.cjs`) |
| PeerJS signaling (WebRTC) | 9000 | WSS | `npm run peerjs` |

`npm run dev` and `npm run lan` both launch Yjs + PeerJS automatically alongside the
frontend. You only ever run two terminal commands.

### Why `npm run lan` instead of `npm run dev` for mobile

`npm run dev` uses Vite's development server which serves hundreds of individual unbundled
JavaScript modules. Over WiFi this causes slow initial page loads on mobile (20–30 seconds).

`npm run lan` runs `vite preview` which serves the production build — 2–3 bundled files.
Mobile loads in under 3 seconds. After any code change, run `npm run build` and then
`npm run lan` again.

---

## Transport Layer Security (TLS) — How Each Service Uses the Cert

All four services use the same cert pair at `webrtc/localhost+2.pem` and
`webrtc/localhost+2-key.pem`.

| Service | How TLS is configured |
|---------|-----------------------|
| **Vite** | `vite.config.ts` → `server.https` and `preview.https` read the `.pem` files |
| **Actix backend** | `USE_HTTPS=true` in `.env` → `main.rs` reads `../localhost+2*.pem` via OpenSSL |
| **Yjs** | `yjs-server.cjs` — custom Node HTTPS wrapper (the official `y-websocket-server` CLI has no TLS support) |
| **PeerJS** | `npx peerjs --sslkey localhost+2-key.pem --sslcert localhost+2.pem` |

### Why a custom Yjs server script?

The official `y-websocket-server` binary (`npx y-websocket-server`) is plain HTTP with no TLS
option. Its `--host` CLI flag is also silently ignored — it only reads the `HOST` environment
variable. The custom `webrtc/yjs-server.cjs` wraps the same `setupWSConnection` logic in a
Node `https.createServer` and reads `HOST`/`PORT` env vars correctly.

---

## CORS

The Actix backend (`webrtc/src-rust/src/main.rs`) allows these origins:

```rust
.allowed_origin("http://localhost:5173")
.allowed_origin("https://localhost:5173")
.allowed_origin("http://localhost:4173")
.allowed_origin("https://localhost:4173")
.allowed_origin("http://192.168.1.144:5173")
.allowed_origin("https://192.168.1.144:5173")
.allowed_origin("http://192.168.1.144:4173")
.allowed_origin("https://192.168.1.144:4173")
```

Both HTTP and HTTPS variants are listed because Firefox enforces the `Origin` header strictly
and the protocol must match exactly. Chrome is more permissive on localhost but Firefox is not.

After any CORS change the backend must be **recompiled** (`cargo run --release`) — CORS origins
are compiled in, not read at runtime.

---

## Quick Reference: Switching Between Modes

| What to change | Solo dev → LAN test | LAN test → Solo dev |
|----------------|---------------------|---------------------|
| `.env` VITE_ URLs | Change `localhost` → `192.168.1.144` | Change `192.168.1.144` → `localhost` |
| `.env` USE_HTTPS | stays `true` | stays `true` |
| `DATABASE_URL` | **do not touch** | **do not touch** |
| Backend | `cargo run --release` (rebuild if CORS changed) | same |
| Frontend command | `npm run build` then `npm run lan` | `npm run dev` |
| Access URL | `https://192.168.1.144:5173` | `https://localhost:5173` |

The CORS additions for `192.168.1.144` in `main.rs` are harmless when running in solo dev
mode — localhost requests still match the `localhost` origin rules.
