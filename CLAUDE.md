# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**MIL - Online** is a document automation and collaboration platform for legal professionals. It combines a React frontend with real-time collaborative document editing, WebRTC video conferencing, and a Rust backend with PostgreSQL.

**Architecture summary**: Frontend (React + Vite) → Node WebSocket servers (Yjs, PeerJS) → Rust backend (Actix Web) ← PostgreSQL 16

## Common Development Commands

All commands run from `/webrtc` unless otherwise noted.

### Frontend Development

```bash
# Install dependencies
nvm use
npm install

# Start dev server (includes Yjs WebSocket server)
npm run frontend  # Or: npm run dev

# Check TypeScript compilation
npx tsc --noEmit

# Run ESLint
npm run lint

# Run Jest unit tests
npm test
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

```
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
```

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

### WebSocket Servers (Three Separate Processes)

1. **Yjs y-websocket server**: Syncs Quill document state (`VITE_WS_URL_QUILL`, port 1234)
2. **PeerJS signaling server**: WebRTC handshake (`VITE_WS_URL_PEER`, port 9000)
3. **Rust backend**: Main API + health checks (port 6969)

In production, the Rust backend may handle more responsibilities; in dev, they run independently.

## Development Caveats & Patterns

### Environment Setup

1. **Node version**: Pinned in `.nvmrc`; use `nvm install && nvm use`
2. **mkcert for HTTPS**: Run `mkcert localhost 127.0.0.1 ::1` in `webrtc/` to generate `localhost+2.pem` and `localhost+2-key.pem`
3. **.env file** required in `webrtc/`:
   - `VITE_API_URL`, `VITE_WS_URL_QUILL`, `VITE_WS_URL_PEER`: Point to your local servers
   - `JWT_SECRET`: Shared with Rust backend (must match for token validation)
   - AWS credentials (if using S3 uploads)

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

1. **No Rust backend in test mode?**: When running Jest locally, the backend is not running. Mock API responses in tests or run Docker Compose for end-to-end validation.

2. **Yjs conflicts**: If the Yjs server crashes or WebSocket drops, reconnection is automatic but there's a brief sync window. If editing occurs during downtime, conflicts are resolved by Yjs' CRDT algorithm (last-write-wins for certain operations).

3. **Private keys never leave client**: The Nostr authentication flow keeps private keys in-browser. Never send them to the server.

4. **Token rotation on refresh**: Refresh tokens are invalidated after use. Old refresh tokens cannot be reused (prevents replay attacks).

5. **sqlx offline mode**: The Rust backend uses `SQLX_OFFLINE=true` in Docker. If you change database queries, run `cargo sqlx prepare` locally to regenerate `.sqlx/`.

6. **Concurrent Yjs edits**: Multiple users editing simultaneously can create conflicts. Yjs resolves these deterministically, but test with multiple clients.

7. **WebRTC NAT traversal**: STUN/TURN configuration is in `src/config/Peer.js`. In development on the same LAN, this usually works; for production, ensure TURN servers are reachable.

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
