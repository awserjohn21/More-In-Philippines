# Auto Drafter — WebRTC & Collaborative Sessions

**Auto Drafter** is an advanced document automation and collaboration platform for law firms and legal professionals. This repository contains the **frontend** and **real-time collaboration** layer: video conferencing, real-time document editing, chat, lawyer booking, and admin tools. It works with a Rust backend (in this repo) for API and database.

---

## Short Description

Auto Drafter streamlines legal workflows by combining:

- **Live video sessions** — WebRTC-based video calls per room
- **Real-time document editing** — Collaborative Quill editor synced with Yjs
- **Session management** — Join/leave rooms, name entry, admin vs participant roles
- **Chat** — Sidebar chat during sessions
- **Lawyer discovery & booking** — Public lawyer list, calendar, and booking (including Lightning payments)
- **Admin features** — Calendar, unavailable slots, approvals, verification, profile settings
- **Nostr integration** — Feed, DMs, and Nostr-related utilities
- **Auth** — JWT-based login/signup, protected routes, optional face verification

The app is built for legal practitioners who need to draft letters, affidavits, pleadings, and other documents while collaborating in real time over video and text.

---

## Tech Stack

### Frontend & build

| Category        | Technology |
|----------------|------------|
| **Framework**  | React 18 |
| **Language**   | TypeScript |
| **Build**      | Vite 6 |
| **Routing**    | React Router DOM 7 |
| **State**      | Zustand |

### UI & styling

| Category        | Technology |
|----------------|------------|
| **Components** | React Bootstrap 5 |
| **Icons**      | Font Awesome, React Icons |
| **Calendar**   | React Big Calendar, date-fns, Moment |
| **Alerts**     | SweetAlert2 |

### Real-time & collaboration

| Category        | Technology |
|----------------|------------|
| **Video / WebRTC** | PeerJS (full-mesh peer connections), `peer` (the `peerjs` signaling-server CLI) |
| **Collaborative editor** | Quill, Quill Delta, Quill Cursors, y-quill |
| **CRDT sync**  | Yjs, y-websocket, y-websocket-server |
| **Export**     | quill-to-word |

### Backend & API

The database is running in the server.

| Category        | Technology |
|----------------|------------|
| **Backend**    | Rust (see `src-rust/`, `Dockerfile.backend`) |
| **Database**   | PostgreSQL 16 (Running on Server) |
| **HTTP client**| Axios |
| **Auth**       | JWT (jwt-decode) |

### Other

| Category        | Technology |
|----------------|------------|
| **Nostr**      | nostr-tools, @nostr-dev-kit/ndk, @noble/secp256k1 |
| **Face / liveness** | face-api.js, react-camera-pro |
| **Testing**    | Jest, ts-jest, Newman (Postman) in Docker |
| **Lint**       | ESLint, TypeScript ESLint |

---

## Prerequisites

- **Node.js** (v18+ recommended) and **npm**
- **Rust** toolchain (if running the backend locally)
- **PostgreSQL 16** (or use Docker)
- Optional: **Docker** and **Docker Compose** for full-stack and API tests

---

## How to Run

### 1. Clone and install

```bash
cd webrtc
npm install
```

### 2. Environment variables (frontend)

> **Fastest path:** copy the committed template — `cp .env.example .env` — then fill in the
> secrets from the team password manager. `.env` itself is gitignored, so it is never pushed.
>
> **Required backend vars (the Rust API panics at startup if any is missing):**
> `DATABASE_URL`, `JWT_SECRET`, `AUTODRAFTER_SECRET`, and `CHAT_ENCRYPTION_KEY`. A missing
> `CHAT_ENCRYPTION_KEY` (added with the chat feature) is the usual cause of a backend that
> won't start and a frontend stuck on *"Failed to fetch challenge from server. Network Error."*
> — check the backend terminal for `CHAT_ENCRYPTION_KEY not set or invalid`.
>
> `CHAT_ENCRYPTION_KEY` must be 32 bytes as 64-char hex (`openssl rand -hex 32`). **If you share
> a database with the team, use the team's single shared value** — chat messages are encrypted
> at rest, so a per-dev key makes everyone else's messages undecryptable.

Create a `.env` file in the `webrtc` directory. The app expects:

```env
# Backend API (required for rooms, auth, lawyers, booking, etc.)
VITE_API_URL=http://localhost:6969

# Presence websocket for session roster / occupancy. If omitted, the app uses VITE_API_URL.
VITE_WS_URL_PRESENCE=http://localhost:6969

# WebSocket for Yjs (collaborative editor). Use ws:// or wss://
VITE_WS_URL_QUILL=ws://localhost:1234

# Base URL for PeerJS / WebRTC signaling
VITE_WS_URL_PEER=ws://localhost:9000/peerjs

# Optional: paywall / Lightning
VITE_PAYWALL_SERVER_URL=
```

Replace host/ports if your backend and WebSocket servers run elsewhere.

### 3. Run the frontend only (dev)

```bash
npm run dev
# or
npm run frontend
```

Vite usually serves the app at **http://localhost:5173**.

### 4. Run the backend (Rust API)

Backend runs on port **6969** and needs Postgres and JWT secret. From the repo root (or `webrtc` if Dockerfile is there):

**Option A — Docker Compose (recommended for full stack)**

Create a `.env` (or `.env.test`) next to `docker-compose.yaml` with at least:

```env
DATABASE_URL=postgres://postgres:yourpassword@server:5432/your_db_name
JWT_SECRET=YourRandomSecretKey
AUTODRAFTER_SECRET=[redacted]
POSTGRES_DB=your_db_name
POSTGRES_USER=postgres
POSTGRES_PASSWORD=yourpassword
```

Then:

```bash
docker compose build
docker compose up
```

Backend will be at `http://localhost:6969`. Point `VITE_API_URL` to that.

**Option B — Run backend locally**

Set `DATABASE_URL`, `JWT_SECRET`, and `AUTODRAFTER_SECRET`, then build and run the Rust server (see `src-rust/` and any backend README or Makefile).

`AUTODRAFTER_SECRET` is the maintainer key. It signs Host-level directory announcements and is required at startup. It must be a valid 32-byte secp256k1 private key in hex format. Lawyer badges are signed with the Host's own key, `HOST_OPERATOR_NSEC`, instead.

### 5. Optional: Yjs WebSocket server (collaborative editing)

For real-time Quill sync, run a Yjs WebSocket server, e.g. on port **1234**:

```bash
npx y-websocket-server --host 0.0.0.0 --port 1234
```

Set `VITE_WS_URL_QUILL=ws://localhost:1234` in `.env`. The `package.json` script `yjs` uses TLS (cert/key); for local dev the command above is enough.

### 6. Optional: PeerJS / signaling server

For WebRTC, the app expects a PeerJS server (or compatible signaling) at `VITE_WS_URL_PEER` (e.g. `ws://localhost:9000/peerjs`). Session presence and room occupancy use the Rust backend websocket at `/ws/{room_id}` on the API server, not the PeerJS server.

### 7. Production build

```bash
npm run build
npm run preview   # preview production build locally
```

---

## NPM Scripts

| Script        | Description |
|---------------|-------------|
| `npm run dev` | Start Vite dev server + Yjs + PeerJS concurrently |
| `npm run lan` | Start Vite preview (bundled build) + Yjs + PeerJS, for LAN/mobile testing |
| `npm run frontend` | Start Vite dev server only |
| `npm run frontend:preview` | Start Vite preview (production build) only |
| `npm run yjs` | Start Yjs WebSocket server with TLS (custom cert/key) |
| `npm run peerjs` | Start PeerJS signaling server with TLS (custom cert/key) |
| `npm run kill-ports` | Kill stuck processes on the frontend/Yjs/PeerJS ports plus the Rust backend's 6969 |
| `npm run build` | Build the MLS WASM package, TypeScript build, and Vite production build |
| `npm run build:mls` | Rebuild the `mls-wasm` crate into `src/mls-wasm-pkg` |
| `npm run preview` | Serve production build locally |
| `npm run lint` | Run ESLint |
| `npm run test` | Run Jest tests |

---

## Project structure (high level)

```
webrtc/
├── src/
│   ├── main.tsx              # Entry, routes
│   ├── App.tsx                # Landing / nav
│   ├── config/
│   │   └── api.ts             # VITE_* env (API_URL, WS URLs)
│   ├── components/
│   │   ├── Routes/            # Router, ProtectedRoute
│   │   ├── SessionPage.tsx    # Session UI (Quill + Video + Chat)
│   │   ├── Video/             # VideoConference, WebRTC
│   │   ├── Quill/             # QuillEditor (Yjs)
│   │   ├── Chat/              # Chat sidebar
│   │   ├── Admin/             # Sidebar, Calendar, Auth, Approvals
│   │   ├── Client/            # Home, Lawyers, Calendar, Auth
│   │   ├── States/            # Zustand (Global, Auth, Quill, Nostr, Feed)
│   │   ├── Utils/              # RoomUtils, apiClient, MediaTrack, Nostr, etc.
│   │   └── ...
│   └── ...
├── src-rust/                  # Rust backend
├── docs/                      # organized by component (auth/, nostr/, payments/, chat-attachments/, etc.)
├── postman/                   # Newman/Postman API tests
├── docker-compose.yaml        # DB + backend + newman
├── Dockerfile.backend
├── vite.config.ts
├── package.json
└── README.md
```

---

## Main features (summary)

- **Session page** (`/session/:room`) — Name modal, Quill editor, VideoConference, Chat, End Call. Admin skips name modal.
- **Rooms** — `join_room` / `leave_room` (and leave beacon on unload) via backend API.
- **Video** — WebRTC full mesh over PeerJS; camera/mic cleanup on end call (see `docs/video/CAMERA_MIC_CLEANUP.md`). Connection diagnostics and how to read a failed pair: `docs/networking/video-connection-diagnostics.md`.
- **Collaborative editing** — Quill + Yjs over WebSocket; cursors and sync per room.
- **Auth** — Login/signup, JWT refresh, protected routes for admin/dashboard/profile/approvals.
- **Lawyers & booking** — Public lawyers list, calendar, booking, Lightning payment modal.
- **Admin** — Lawyer calendar, unavailable slots, verification, approvals, profile (Lightning, servers, keys, relays, Pro Bono codes).

---

## Testing

- **Frontend:** `npm run test` (Jest).
- **API (Docker):** See `postman/README.md` for the testing standards and `scripts/README.md` for one-time setup (`./scripts/setup-docker.sh` generates `.env.test`). Then run:
  - `docker compose --env-file .env.test up --exit-code-from newman --abort-on-container-exit`
  - or `./postman/run-all.sh` to run every domain collection sequentially.
- **Lint:** `npm run lint`.

---

## Documentation

- `docs/video/CAMERA_MIC_CLEANUP.md` — Camera/microphone cleanup on end call and related fixes.
- `docs/nostr/nostr-nips-and-kinds.md` — Audit of every Nostr NIP and event kind actually referenced in code, cross-checked against what's only documented vs. actually implemented.
- `postman/README.md` — Local API/integration testing with Docker and Newman (naming convention, JWT-forging pattern, fixtures, CI wiring).
- `scripts/README.md` — One-time local setup for the integration suite (`./scripts/setup-docker.sh`).

---

## License

See [License](../README.md#license) in the root README.
