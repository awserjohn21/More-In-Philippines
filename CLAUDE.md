# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**MIL - Online** is a document automation and collaboration platform for legal professionals. It combines a React frontend with real-time collaborative document editing, WebRTC video conferencing, and a Rust backend with PostgreSQL.

**Architecture summary**: Frontend (React + Vite) → Node WebSocket servers (Yjs, PeerJS) → Rust backend (Actix Web) ← PostgreSQL 16

### Key Architectural Decisions

- **Nostr for identity & profiles**: Users authenticate via Nostr challenge-response (no passwords). Lawyer profiles are published as Nostr kind-0 events on public relays rather than stored in the database—this lets lawyers own and control their profile data. See [Why Nostr?](#why-nostr) section below for details.
- **Three separate WebSocket processes**: Yjs (document sync), PeerJS (WebRTC signaling), and the Rust backend run as independent services during development, allowing targeted debugging if one layer fails.
- **CRDT-based collaboration**: Yjs resolves concurrent edits deterministically, so multiple lawyers can edit the same document simultaneously without conflicts.
- **Room-based sessions**: Each collaboration session is identified by a room ID; rooms track active participants, shared document state, and WebRTC connections.

### Repository Layout (top level)

This repo is a monorepo, but **`webrtc/` is the only actively developed application**. Be aware of the other top-level entries so you don't waste time in dead ends:

- **`webrtc/`** — the real app (React frontend + `src-rust` Actix backend + `paywall-server`). Almost all work happens here.
- **`letter_backend/`, `letter_frontend/`, `webrtc2/`** — scaffolding stubs (mostly empty `src/` subdirs, no `Cargo.toml`/`package.json`). Not wired into the build; treat as WIP/experimental unless told otherwise.
- **`db/migrations/`** (root) — standalone SQL migrations (e.g. `001_super_admin_approval.sql`), separate from `webrtc/db/dump.sql` which is the full schema loaded at container startup.
- **Root `*.md` files** (`CODEBASE.md`, `DESIGN.md`, `PAYMENT-SYSTEM.md`, `PAYWALL_SETUP.md`, `problems.md`, dated issue notes, etc.) — ad-hoc design/status docs. Useful for background but may be stale; trust the code over these.

## Common Development Commands

All commands run from `webrtc/` unless otherwise noted.

### Frontend Development

```bash
# Install dependencies
nvm use
npm install

# Start dev server with all three WebSocket servers (Yjs, PeerJS, Vite)
npm run dev

# Start individual services separately (useful for debugging specific layers)
npm run frontend          # Just Vite dev server (port 5173)
npm run yjs              # Just Yjs WebSocket server (port 1234)
npm run peerjs           # Just PeerJS signaling server (port 9000)

# LAN testing: Vite preview + Yjs + PeerJS (for testing on other machines)
npm run lan

# Kill stuck ports if services fail to clean up (frontend Yjs/Vite/PeerJS ports plus the Rust backend's 6969)
npm run kill-ports

# Check TypeScript compilation
npx tsc --noEmit

# Run ESLint
npm run lint

# Run all Jest tests
npm test

# Run a single test file by pattern
npm test -- --testPathPattern=SessionPage
# Or run tests matching a name pattern
npm test -- --testNamePattern="authentication"
```

### Rust Backend

```bash
cd src-rust

# Build release binary
cargo build --release

# Run dev (with hot reload via `watch` crate)
cargo run

# Format and lint
cargo fmt
cargo clippy
```

### Integration & Container Testing

```bash
# From /webrtc: Run full Docker Compose stack (DB + backend + Newman tests)
docker compose --env-file .env.test up --exit-code-from newman --abort-on-container-exit

# Simulate GitHub Actions locally (requires 'act')
act push --secret-file webrtc/.env.test
```

### Database

After schema changes to the Rust backend:

```bash
cd src-rust
cargo sqlx prepare
```

This updates `.sqlx/` for compile-time query validation.

## Directory Structure

```text
webrtc/
├── src/
│   ├── main.tsx                    # Vite entry point, React root
│   ├── App.tsx                     # Root component, routing setup
│   ├── config/
│   │   ├── api.ts                  # VITE_* environment variables (API, WS URLs)
│   │   ├── Peer.js                 # PeerJS signaling server config
│   │   └── Server.js               # WebRTC server setup
│   ├── components/
│   │   ├── SessionPage.tsx         # Main room: Quill + Video + Chat
│   │   ├── Routes/                 # React Router setup, ProtectedRoute
│   │   ├── Auth/                   # Login/signup, Nostr challenge-response
│   │   ├── Admin/                  # Admin sidebar, calendar, approvals
│   │   ├── Client/                 # Lawyer list, booking, client home
│   │   ├── Video/                  # WebRTC video component, SimpleSperm peers
│   │   ├── Quill/                  # Editor, y-quill binding, Yjs sync
│   │   ├── Chat/                   # Chat sidebar
│   │   ├── Feed/                   # Nostr feed integration
│   │   ├── ProfileSettings/        # User profile configuration
│   │   ├── States/                 # Zustand stores (Auth, Global, Quill, Nostr, Feed)
│   ├── constants/
│   │   └── texts.ts                # Long static strings (e.g., help text, copy)
│   ├── __tests__/ & test/          # Test files
│   └── index.css                   # Global styles
├── src-rust/                        # Rust backend (Actix Web)
│   ├── src/
│   │   ├── main.rs                 # Routes, middleware, auth, DB pool setup
│   │   ├── components/             # JWT validation, query builders, Nostr verification
│   │   └── structs/                # Request/response DTOs, user types
│   └── Cargo.toml
├── db/
│   └── dump.sql                    # PostgreSQL schema & initial data
├── postman/
│   ├── collection.json             # API endpoints for manual testing
│   └── environment.json            # Base URL, JWT_SECRET, variables
├── docs/                           # Implementation guides
├── Dockerfile.backend              # Multi-stage Rust binary build
├── docker-compose.yaml             # DB + Rust backend + Newman tests
├── eslint.config.js                # ESLint + React Hook rules
├── vite.config.ts                  # Dev server config (HTTPS commented out)
├── jest.config.cjs                 # Jest test environment setup
├── tsconfig.json                   # TypeScript references
└── package.json                    # Dependencies, scripts

paywall-server/                     # Separate Rust service (Lightning payments)
  └── Cargo.toml

.env                               # Environment variables (API URL, WS URLs, JWT secret, AWS creds)
.env.test                          # Test environment variables (for Docker Compose)
.nvmrc                             # Node.js version pinning (for nvm)
```

### Additional Services

**paywall-server/** — Separate Rust microservice for Lightning Network payments (lawyer booking with Bitcoin). Runs on port 8084 (`VITE_PAYWALL_SERVER_URL`). Not required for basic development; only needed when testing the payment flow.

## Why Nostr?

MIL - Online uses [Nostr](https://nostr.com) (Notes and Other Stuff Transmitted by Relays) for **identity** and **lawyer profile storage**. This is a deliberate architectural choice:

1. **Identity (authentication)**: Users have a keypair (public key `npub`, private key `nsec`). Login works via challenge-response: server issues a challenge, client signs it with their private key, server verifies the signature. No passwords, no private keys ever sent to the server.

2. **Profile data (lawyer profiles)**: Instead of storing lawyer profiles in PostgreSQL, they're published as Nostr kind-0 events to public relays. When lawyers update their profile (name, bio, address), the frontend publishes the event and Nostr relays distribute it. When the "Available Lawyers" page loads, it fetches approved lawyer `npub` values from the backend, then subscribes to Nostr relays to fetch their profile data. This means **lawyers own their profile data**—it's not locked in MIL - Online's database.

**Important caveat**: Relay URL consistency matters. A trailing slash difference (`wss://nos.lol/` vs `wss://nos.lol`) or a missing relay means published updates won't be seen by the UI after a refresh. Both the publishing relay list and the reading relay list must overlap.

See the `src/components/States/NostrStates.tsx` for implementation details.

## Architecture Patterns

### State Management: Zustand

Global state is managed via Zustand stores in `src/components/States/`:

- **AuthStates**: JWT tokens, user role (admin/client), login/logout
- **GlobalStates**: Room ID, user name, active users in room
- **QuillStates**: Shared document state, Yjs binding
- **NostrStates**: Nostr keys, DM cache, relay connections
- **FeedStates**: Nostr feed cache

Each store has a corresponding `*Types.tsx` file with TypeScript interfaces.

### Real-Time Collaboration

- **Yjs**: CRDT library for conflict-free document merging
- **y-quill**: Binding between Quill editor and Yjs Y.Text
- **y-websocket**: Syncs Yjs updates over WebSocket to server at `VITE_WS_URL_QUILL`
- **Quill**: Rich editor with cursors (via quill-cursors, quill-delta)

The Yjs server is a separate Node.js process (launched with `npm run yjs` or embedded in dev mode).

### WebRTC Video

- **SimpleSperm + PeerJS**: Peer-to-peer video, audio, screen share
- **PeerJS signaling**: Handshake via server at `VITE_WS_URL_PEER`
- **Peer.js config**: Defines signaling server, reconnect settings
- **Video component**: Tracks local/remote MediaStreams, manages ICE candidates

### Authentication & Authorization

1. **Nostr challenge-response** (login):
   - Server generates random challenge
   - Client signs with `nsec` or browser extension
   - Server verifies signature against public key
   - No private keys sent to server

2. **JWT tokens** (API authorization):
   - Access token (5 min expiry) in `Authorization: Bearer <token>`
   - Refresh token (30 day expiry) in HTTP-only cookie
   - Tokens are rotated on refresh to detect replay attacks
   - Validated in Rust backend via HMAC SHA256

3. **Protected routes**: `ProtectedRoute` component checks token validity and redirects to login if needed

### Backend API

- **Base URL**: `VITE_API_URL` (typically `https://localhost:6969`)
- **Client**: Axios instance in `src/components/Utils/apiClient.ts`
- **Endpoints**: Documented in Postman collection (`postman/collection.json`)
- **Auth**: JWT passed in `Authorization` header; Rust backend validates and extracts `user_id`, `role`

### Error Handling Contract (mandatory)

`.github/instructions/error-handling.instructions.md` defines required, codebase-specific error patterns for all Rust backend (`src-rust`, `paywall-server`) and frontend (`src/**/*.ts(x)`) code. **Read it before editing those files.** Key rules:

- **Single JSON error shape** for every error response: `{ "error": "<human message>", "code": "<MACHINE_CODE>", "details": {} }`. `error` is always present and safe to display; `code` is an optional slug for frontend branching (e.g. `CHALLENGE_NOT_FOUND`, `INVALID_SIGNATURE`); `details` must never contain stack traces or raw SQL.
- **Frontend** narrows Axios errors via `extractApiError(err)` (in `src/components/Utils/apiClient.ts`) rather than reading `err.message` directly.
- **Startup misconfig** (missing certs, missing `DATABASE_URL`) must fail loud and fast; **runtime handler errors must never crash the process**.
- Auth, Yjs/WebRTC sync, and Lightning payment failures must surface to the user — silent failures here are treated as bugs.

### WebSocket Servers (Three Separate Processes)

In dev, three independent WebSocket services run:

1. **Yjs y-websocket server** (port 1234): Syncs Quill document state (`VITE_WS_URL_QUILL`). Manages CRDT updates across all clients editing the same document. If this crashes, document sync stops but video/chat continue.
2. **PeerJS signaling server** (port 9000): WebRTC handshake and peer discovery (`VITE_WS_URL_PEER`). If this crashes, video calls can't establish but existing connections may persist.
3. **Rust backend** (port 6969): Main API, database, auth, health checks. If this crashes, all API calls fail, but Yjs/PeerJS may still allow editing/video briefly before reconnect attempts fail.

**Debugging tip**: Run each separately (`npm run frontend`, `npm run yjs`, `npm run peerjs`) to isolate which layer is failing. If one service restarts, WebSocket clients auto-reconnect with exponential backoff.

In production, the Rust backend typically absorbs more responsibilities; in dev, separation aids debugging.

### AI Screening & Background Workers (Rust backend)

The backend runs **on-device ML inference** (no external AI API) to screen legal-aid documents. Two independent subsystems live in `src-rust/src/components/services/`:

1. **Certificate-of-indigency screening** (`screening_inference.rs` + `screening_processor.rs`): a **Gemma-4-E2B-IT ONNX** classifier (three ONNX sessions: `vision_encoder`, `embed_tokens`, `decoder_model_merged`, loaded once at startup, CPU). Backs the `screening_submissions` table and the frontend `src/components/Screening/` + `SuperAdmin/IndigencyScreening/`.
2. **Affidavit-of-lawyer screening** (`affidavit_inference.rs` + `affidavit_processor.rs`): reuses the same `GemmaOnnxClient`/`InferenceClient` trait with an **OCR-extraction** prompt plus a deterministic rule-based compliance check. Backs `affidavit_screening_submissions`.

Key patterns to preserve when touching this code:

- **Non-fatal model load**: the model dir (`SCREENING_MODEL_DIR`, default `models/gemma4-e2b-onnx-q4`) is loaded at startup; if missing, the backend logs and **continues without workers** rather than crashing. Two separate `GemmaOnnxClient` instances are created (one per worker) so their ONNX sessions don't contend.
- **DB-polling worker model**: `start_screening_worker` / `start_affidavit_worker` are spawned background tasks that poll for queued rows, run inference, and write results back. Tunable via `*_WORKER_POLL_MS`, `*_MAX_CONCURRENCY`, `*_INFERENCE_TIMEOUT_SECS`.
- **Two orthogonal status columns** on submission tables: `processing_state` (`queued`→`running`→`completed`/`failed`, machine-owned by the worker) vs. `status` (`pending`/`approved`/`rejected`, the human reviewer's decision). Don't conflate them — the ML result is advisory; a human still approves/rejects.

### Other backend services

- **Chat encryption at rest** (`message_crypto.rs`): chat is stored as AES-256-GCM ciphertext + per-message nonce (`chat_messages.content_ciphertext` / `content_nonce`). The server holds the key (`CHAT_ENCRYPTION_KEY`, 32-byte hex) and decrypts on demand. **This is NOT end-to-end** — the platform can read chat (for compliance/audit export).
- **Badge generation** (`badge_generator.rs`): renders lawyer verification badges as images (backs `lawyer_badges`).
- **Payments**: beyond the Lightning `paywall-server`, the main backend has a **BTCPay on-chain** flow (`btcpay_onchain_payments`, `invoices` tables). Timestamps here use `chrono::DateTime<Utc>` / `timestamptz`.

### Calendar (frontend)

`src/components/Calendar/` is a reusable FullCalendar component with holiday blocking (`holidays.ts`), geolocation, and **UTC-normalized** date handling (`timezone.ts`) — booking times are stored/compared in UTC. This is actively developed; prefer it over older ad-hoc calendar code.

## Development Caveats & Patterns

### Environment Setup

1. **Node version**: Pinned in `.nvmrc`; use `nvm install && nvm use`
2. **mkcert for HTTPS**: Run `mkcert localhost 127.0.0.1 ::1` in `webrtc/` to generate `localhost+2.pem` and `localhost+2-key.pem`
3. **.env file** required in `webrtc/`:
   - `VITE_API_URL`, `VITE_WS_URL_QUILL`, `VITE_WS_URL_PEER`: Point to your local servers
   - `JWT_SECRET`: Shared with Rust backend (must match for token validation)
   - AWS credentials (if using S3 uploads)
4. **Backend-only env** (Rust `src-rust`, not `VITE_`-prefixed): `DATABASE_URL`, `JWT_SECRET`, `AUTODRAFTER_SECRET`, `USE_HTTPS`, `LOG_FORMAT`. For AI screening + chat encryption also: `CHAT_ENCRYPTION_KEY` (32-byte hex, **required** — startup asserts it), `SCREENING_MODEL_DIR`, and the worker tunables `SCREENING_*` / `AFFIDAVIT_*` (`_WORKER_POLL_MS`, `_MAX_CONCURRENCY`, `_INFERENCE_TIMEOUT_SECS`). See [AI Screening & Background Workers](#ai-screening--background-workers-rust-backend). For Tech Admin ticket escalation: `MAINTAINER_GITHUB_TOKEN` / `MAINTAINER_ESCALATION_REPO` (optional — falls back to logging if unset, never the main MIL - Online repo), `SLA_WORKER_POLL_MS` / `SLA_URGENT_AGE_SECS` (visual-only overdue flagging).

### Styling & CSS

- React Bootstrap 5 for UI components (avoid custom CSS where possible)
- Global styles in `src/index.css`
- Per-component CSS in `src/components/css/`
- Icons: Font Awesome (solid), React Icons

### Testing

- **Frontend unit tests**: Jest + React Testing Library, run with `npm test`
- **Integration tests**: Postman/Newman in Docker Compose (tests API endpoints, DB, auth flow)
- **Test data**: Loaded from `db/dump.sql` on container startup

### Important Caveats

1. **No Rust backend in test mode**: When running Jest locally, the backend is not running. Mock API responses in tests or run Docker Compose (`docker compose --env-file .env.test up`) for end-to-end validation.

2. **Yjs conflicts**: If the Yjs server crashes or WebSocket drops, reconnection is automatic but there's a brief sync window. If editing occurs during downtime, Yjs' CRDT algorithm resolves conflicts deterministically (operations are position-based, not time-based). Test concurrent edits with multiple clients to verify behavior.

3. **Private keys never leave client**: The Nostr authentication flow keeps private keys in-browser. Never send them to the server. Users sign challenges locally.

4. **Token rotation on refresh**: Refresh tokens are invalidated after use. Old refresh tokens cannot be reused (prevents replay attacks). Tokens are validated with HMAC SHA256 in the Rust backend.

5. **sqlx offline mode**: The Rust backend uses `SQLX_OFFLINE=true` in Docker for compile-time query validation. If you add/change database queries in `src-rust`, run `cargo sqlx prepare` locally to regenerate `.sqlx/` before building Docker images. Without this, the compile-time checks will fail.

6. **Relay consistency for Nostr**: Published profile updates only sync if the publishing relay is in the reading relay list. Check that relay URLs match exactly (trailing slashes, subdomains). This is a common source of "profile updated but didn't persist" bugs.

7. **WebRTC NAT traversal**: STUN/TURN configuration is in `src/config/Peer.js`. On the same LAN, STUN usually works. For production or across WANs, ensure TURN servers are configured and reachable.

8. **CI has two parallel jobs**: `.github/workflows/ci.yaml` triggers on push/PR to `main`. `integration-tests` synthesizes `webrtc/.env` from GitHub secrets and runs `docker compose up --abort-on-container-exit --exit-code-from newman` (the full Docker stack). `code-quality` runs `cargo fmt --check`, `cargo clippy`, and `cargo test` with no Docker or DB. Jest and ESLint are not run in CI yet -- run them locally before pushing.

## Commit Message Convention

Follow conventional commits:

- `feat:` new feature
- `fix:` bug fix
- `docs:` documentation
- `test:` test additions or updates
- `refactor:` code refactoring (no feature change)
- `style:` formatting only
- `chore:` dependency updates, tooling

Example: `feat(auth): add Nostr extension login support`

## Key Files to Know

- **Auth logic**: `src/components/Auth/`, `src/components/States/AuthStates.tsx`
- **API calls**: `src/components/Utils/apiClient.ts`, `src/config/api.ts`
- **Yjs integration**: `src/components/Quill/`
- **WebRTC setup**: `src/components/Video/`, `src/config/Peer.js`
- **Rust routes & middleware**: `webrtc/src-rust/src/main.rs`
- **Database schema**: `webrtc/db/dump.sql`
- **Postman tests**: `webrtc/postman/collection.json`

## Useful Resources Within This Repo

- `README.md`: Detailed setup, security design, testing methods
- `webrtc/docs/`: Implementation guides (e.g., camera/mic cleanup, testing strategies)
- `.github/workflows/`: CI/CD pipelines (test, build, deploy)
