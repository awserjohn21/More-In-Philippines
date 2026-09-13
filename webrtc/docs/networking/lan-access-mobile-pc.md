# Accessing the dev site from both Mobile and PC on the LAN

How to run MIL - Online locally so a phone **and** a PC can use it at the same time —
e.g. to simulate a real client ↔ lawyer session across two devices.

> **The one idea that explains everything below:** `localhost` is *device-relative*.
> On the PC it means the PC; on the phone it means the phone. The frontend page is
> just static files served by Vite — the React app actually **runs on whichever
> device opened it**, and from there it calls the API/WebSocket URLs. If those URLs
> say `localhost`, the phone calls *itself* and finds nothing there. That is why
> "only PC works."

The machine running the servers in this setup has LAN IP **`<lan-ip>`**.
Substitute your own where you see it (`hostname -I` to find it).

---

## Services and ports

All four dev servers already bind to `0.0.0.0` (every interface), so they are
reachable over the LAN. Each is served over HTTPS/WSS with the mkcert dev certs.

| Service        | Port | Env var                | Notes                                   |
|----------------|-----:|------------------------|-----------------------------------------|
| Vite frontend  | 5173 | (page origin)          | The site you open in the browser        |
| Rust API       | 6969 | `VITE_API_URL`         | Login, auth, presence (`VITE_WS_URL_PRESENCE`) |
| Yjs sync       | 1234 | `VITE_WS_URL_QUILL`    | Collaborative document editing (WSS)    |
| PeerJS signal  | 9000 | `VITE_WS_URL_PEER`     | WebRTC handshake for video (WSS)        |
| Paywall/LN     | 8084 | `VITE_PAYWALL_SERVER_URL` | HTTP only — see caveats             |
| Invite links   | 5173 | `FRONTEND_BASE_URL`    | Server-side only (not `VITE_`-prefixed) — see caveat below |

---

## Root cause (two separate problems)

**1. Frontend pointed its backends at `localhost`.**
In `webrtc/.env`, `VITE_API_URL` and friends were `https://localhost:…`. The phone
loaded the page from the PC's IP but then tried to reach `localhost` (itself) for
the API — every call failed. Login showed a generic **network error**.

**2. The backend served a cert that didn't cover the LAN IP.**
The Rust backend runs from `src-rust/` and loads *its own* copy of the pem files
there. That copy was an **older mkcert cert whose SAN only listed
`localhost / 127.0.0.1 / ::1`** — not `<lan-ip>`. So even after fixing the
URLs, the phone refused the TLS connection to `:6969`. (The frontend, Yjs, and
PeerJS certs in `webrtc/` were already up to date and included the LAN IP.)

---

## The fix (what was changed)

1. **`webrtc/.env`** — repointed the frontend backend URLs from `localhost` to the
   LAN IP:

   ```dotenv
   VITE_API_URL=https://<lan-ip>:6969
   VITE_WS_URL_PRESENCE=https://<lan-ip>:6969
   VITE_WS_URL_QUILL=https://<lan-ip>:1234
   VITE_WS_URL_PEER=https://<lan-ip>:9000/peerjs
   VITE_PAYWALL_SERVER_URL=http://<lan-ip>:8084
   FRONTEND_BASE_URL=https://<lan-ip>:5173
   ```

   `FRONTEND_BASE_URL` is easy to miss because it isn't `VITE_`-prefixed and doesn't
   affect the page load itself — it's read server-side by the Rust backend to build
   Paralegal invite links (`POST /api/superadmin/invites`; invite-based account
   creation is paralegal-only — there is no more Tech Admin role). If it's left at
   `localhost`, invites generated on the PC still say `localhost` in the link even
   though every other part of the site already works over LAN.

2. **CORS allow-list** — the backend (`webrtc/src-rust/src/main.rs`) reads its
   allowed origins at runtime from the `CORS_ALLOWED_ORIGINS` environment variable
   (comma-separated, checked dynamically via `.allowed_origin_fn`), falling back to
   a hardcoded default list if unset. No source edit or recompile is needed — set
   this in `.env` so the backend accepts requests whose `Origin` is the LAN IP:

   ```env
   CORS_ALLOWED_ORIGINS=http://localhost:5173,https://localhost:5173,http://localhost:4173,https://localhost:4173,http://<lan-ip>:5173,https://<lan-ip>:5173,http://<lan-ip>:4173,https://<lan-ip>:4173
   ```

3. **Backend cert** — copied the current LAN-IP certs into the backend's working
   directory so `:6969` serves a cert whose SAN includes `<lan-ip>`:

   ```bash
   cd webrtc
   cp -f localhost+2.pem localhost+2-key.pem src-rust/
   ```

---

## Run it

```bash
# Terminal 1 — backend (CORS_ALLOWED_ORIGINS + cert changes take effect on restart, no recompile needed)
cd webrtc/src-rust && cargo run

# Terminal 2 — frontend + Yjs + PeerJS (reloads .env)
cd webrtc && npm run dev
```

Then open **`https://<lan-ip>:5173`** on both devices.
(The PC can still use `https://localhost:5173` — the cert covers both.)

---

## Mobile cert trust

The phone doesn't trust the mkcert root CA, so each HTTPS port will show a warning.

**Installing the root CA is mandatory, not just the "clean" option.** A click-through
"proceed anyway" exception only covers plain HTTPS page loads — it does **not** cover
WebSocket (`wss://`) handshakes. The presence/knock socket (`:6969`), Yjs (`:1234`),
and PeerJS (`:9000`) are all `wss://`. Mobile browsers fail those handshakes silently:
no interstitial, no bypass UI, no console error a typical user would notice. The page
loads fine and looks healthy — you just never get a knock, never see the other
participant, and the document never syncs. This is the most common cause of
"joined the room but see nobody" on a phone that hasn't installed the CA yet, even
after clicking through the `:5173` warning.

- Install the mkcert root CA on the phone. On this machine it lives at
  `~/.local/share/mkcert/rootCA.pem`. Transfer it to the phone, then:
  - **iOS:** install the profile → Settings → General → About → Certificate Trust
    Settings → enable it.
  - **Android:** Settings → Security → Install a certificate → CA certificate.
- After installing the CA, do a hard reload of `https://<lan-ip>:5173` before
  testing — a cached page load from before the CA was trusted can still be running
  against an already-failed socket.
- If knocks/video/sync still don't work after the CA is installed and trusted, the
  cause is no longer TLS — check the browser's network/console tooling (remote
  DevTools via `chrome://inspect` for Android, Safari's Develop menu for iOS) for
  whether the presence WebSocket actually reaches `onopen`, and whether PeerJS
  reaches `peer.on("open")`.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| "Network error" on login | API URL still `localhost`, or `:6969` cert missing LAN IP | Check `.env`; confirm backend cert SAN (below); restart backend |
| Login works, but API calls are blocked with a CORS message | Origin (LAN IP:5173) not in `CORS_ALLOWED_ORIGINS` | Add the origin to `CORS_ALLOWED_ORIGINS` in `.env`, restart backend |
| Joined the room, roster/knock never updates | Presence `:6969` `wss://` cert not trusted (device hasn't installed the root CA) | Install the mkcert root CA on the device — clicking through the `:5173` warning does not cover `wss://` |
| Page loads but document won't sync | Yjs `:1234` `wss://` cert not trusted on the device | Install the root CA (see Mobile cert trust above) — there is no click-through option for `wss://` |
| Video never connects | PeerJS `:9000` `wss://` cert not trusted, or no usable ICE path | Install the root CA; then run `__videoDiag()` in the console to see which tier the pair reached and what candidates it gathered |
| Paywall/Lightning calls fail from a device using the IP | Mixed content: HTTPS page → `http://` paywall | See caveat below |

**Verify a server's cert actually covers the LAN IP:**

```bash
echo | openssl s_client -connect <lan-ip>:6969 -servername <lan-ip> 2>/dev/null \
  | openssl x509 -noout -ext subjectAltName
# SAN must list: IP Address:<lan-ip>
```

---

## Caveats

- **Paywall is HTTP, not HTTPS.** `VITE_PAYWALL_SERVER_URL` is `http://…:8084`.
  A browser lets an HTTPS page call `http://localhost` (treated as trustworthy) but
  **blocks** `http://<lan-ip>` as mixed content. So the Lightning booking flow
  won't work from a device that loads the site by IP until the paywall server also
  runs over HTTPS. General client ↔ lawyer testing is unaffected.
- **The IP still needs updating in a couple of places.** If the LAN IP changes
  (DHCP lease), update `.env` (`VITE_*` URLs, `FRONTEND_BASE_URL`) and
  `CORS_ALLOWED_ORIGINS`, and re-verify the certs. Since `CORS_ALLOWED_ORIGINS` is
  a runtime env var checked via `.allowed_origin_fn`, only a backend restart is
  needed — no recompile.
- **WebRTC across networks.** ICE configuration lives in `src/config/api.ts`
  (`PEER_CONFIG.config.iceServers`, from `VITE_STUN_URLS`) — not `src/config/Peer.js`,
  which is dead code and never held it. The room is deliberately **STUN-only**, with no
  TURN fallback: a pair connects either `host`/`host` (same LAN) or `srflx`/`srflx` (via
  STUN), and one that can find neither path fails rather than relaying.

  Two same-LAN failure modes are worth knowing, because they look like a cross-network
  problem but are not: a network that blocks **mDNS** multicast stops Chrome's
  `<uuid>.local` host candidates from resolving, and the reflexive fallback then needs
  **NAT hairpinning**, which many routers don't do. That combination is why two people in
  the same office can fail to connect while both reach someone at home.

  To tell these apart, run `__videoDiag()` in the browser console for a per-peer verdict
  (tier reached, candidates gathered, mDNS flag), or `__videoDiagSave()` to export the full
  record. Collect the export from **every** participant — a single side's log cannot
  distinguish "they sent no candidates" from "we rejected theirs", which is precisely the
  limitation of `chrome://webrtc-internals`.
