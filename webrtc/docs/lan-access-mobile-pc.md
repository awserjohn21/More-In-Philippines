# Accessing the dev site from both Mobile and PC on the LAN

How to run MIL - Online locally so a phone **and** a PC can use it at the same time —
e.g. to simulate a real client ↔ lawyer session across two devices.

> **The one idea that explains everything below:** `localhost` is *device-relative*.
> On the PC it means the PC; on the phone it means the phone. The frontend page is
> just static files served by Vite — the React app actually **runs on whichever
> device opened it**, and from there it calls the API/WebSocket URLs. If those URLs
> say `localhost`, the phone calls *itself* and finds nothing there. That is why
> "only PC works."

The machine running the servers in this setup has LAN IP **`192.168.1.160`**.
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

---

## Root cause (two separate problems)

**1. Frontend pointed its backends at `localhost`.**
In `webrtc/.env`, `VITE_API_URL` and friends were `https://localhost:…`. The phone
loaded the page from the PC's IP but then tried to reach `localhost` (itself) for
the API — every call failed. Login showed a generic **network error**.

**2. The backend served a cert that didn't cover the LAN IP.**
The Rust backend runs from `src-rust/` and loads *its own* copy of the pem files
there. That copy was an **older mkcert cert whose SAN only listed
`localhost / 127.0.0.1 / ::1`** — not `192.168.1.160`. So even after fixing the
URLs, the phone refused the TLS connection to `:6969`. (The frontend, Yjs, and
PeerJS certs in `webrtc/` were already up to date and included the LAN IP.)

---

## The fix (what was changed)

1. **`webrtc/.env`** — repointed the frontend backend URLs from `localhost` to the
   LAN IP:

   ```dotenv
   VITE_API_URL=https://192.168.1.160:6969
   VITE_WS_URL_PRESENCE=https://192.168.1.160:6969
   VITE_WS_URL_QUILL=https://192.168.1.160:1234
   VITE_WS_URL_PEER=https://192.168.1.160:9000/peerjs
   VITE_PAYWALL_SERVER_URL=http://192.168.1.160:8084
   ```

2. **`webrtc/src-rust/src/main.rs`** — updated the CORS allow-list so the backend
   accepts requests whose `Origin` is the LAN IP (it previously whitelisted a stale
   `192.168.1.144`):

   ```rust
   .allowed_origin("http://192.168.1.160:5173")
   .allowed_origin("https://192.168.1.160:5173")
   .allowed_origin("http://192.168.1.160:4173")
   .allowed_origin("https://192.168.1.160:4173")
   ```

3. **Backend cert** — copied the current LAN-IP certs into the backend's working
   directory so `:6969` serves a cert whose SAN includes `192.168.1.160`:

   ```bash
   cd webrtc
   cp -f localhost+2.pem localhost+2-key.pem src-rust/
   ```

---

## Run it

```bash
# Terminal 1 — backend (recompiles; CORS + cert changes take effect on restart)
cd webrtc/src-rust && cargo run

# Terminal 2 — frontend + Yjs + PeerJS (reloads .env)
cd webrtc && npm run dev
```

Then open **`https://192.168.1.160:5173`** on both devices.
(The PC can still use `https://localhost:5173` — the cert covers both.)

---

## Mobile cert trust

The phone doesn't trust the mkcert root CA, so each HTTPS port will show a warning.
Pick one:

- **Quick (per session):** In the phone browser, visit each service URL once and tap
  "proceed anyway": `https://192.168.1.160:6969`, `:1234`, `:9000`, and `:5173`.
  Until all are accepted, login / document sync / video will silently fail even
  though the page loads.
- **Clean (recommended):** Install the mkcert root CA on the phone. On this machine
  it lives at `~/.local/share/mkcert/rootCA.pem`. Transfer it to the phone, then:
  - **iOS:** install the profile → Settings → General → About → Certificate Trust
    Settings → enable it.
  - **Android:** Settings → Security → Install a certificate → CA certificate.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| "Network error" on login | API URL still `localhost`, or `:6969` cert missing LAN IP | Check `.env`; confirm backend cert SAN (below); restart backend |
| Login works, but API calls are blocked with a CORS message | Origin (LAN IP:5173) not in the backend allow-list | Add the origin in `main.rs`, rebuild backend |
| Page loads but document won't sync | Yjs `:1234` cert not accepted on the device | Accept the `:1234` cert, or install the root CA |
| Video never connects | PeerJS `:9000` cert not accepted, or NAT/TURN | Accept the `:9000` cert; for cross-network use TURN in `src/config/Peer.js` |
| Paywall/Lightning calls fail from a device using the IP | Mixed content: HTTPS page → `http://` paywall | See caveat below |

**Verify a server's cert actually covers the LAN IP:**

```bash
echo | openssl s_client -connect 192.168.1.160:6969 -servername 192.168.1.160 2>/dev/null \
  | openssl x509 -noout -ext subjectAltName
# SAN must list: IP Address:192.168.1.160
```

---

## Caveats

- **Paywall is HTTP, not HTTPS.** `VITE_PAYWALL_SERVER_URL` is `http://…:8084`.
  A browser lets an HTTPS page call `http://localhost` (treated as trustworthy) but
  **blocks** `http://192.168.1.160` as mixed content. So the Lightning booking flow
  won't work from a device that loads the site by IP until the paywall server also
  runs over HTTPS. General client ↔ lawyer testing is unaffected.
- **The IP is hardcoded.** If the LAN IP changes (DHCP lease), update `.env`, the
  CORS list in `main.rs`, and re-verify the certs. If this becomes routine, switch
  the CORS check to an `allowed_origin_fn` that accepts any `192.168.1.x:5173`
  origin so the backend no longer needs a recompile per IP.
- **WebRTC across networks.** Same-LAN video works via STUN. Across different
  networks you need reachable TURN servers configured in `src/config/Peer.js`.
