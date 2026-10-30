# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**MoreInLaw - Online** is a document automation and collaboration platform for legal professionals. It combines a React frontend with real-time collaborative document editing, WebRTC video conferencing, and a Rust backend with PostgreSQL.

**Architecture summary**: Frontend (React + Vite) → Node WebSocket servers (Yjs, PeerJS) → Rust backend (Actix Web) ← PostgreSQL 16

### Key Architectural Decisions

- **Nostr for identity & profiles**: Users authenticate via Nostr challenge-response (no passwords). Lawyer profiles are published as Nostr kind-0 events on public relays rather than stored in the database—this lets lawyers own and control their profile data. See [Why Nostr?](#why-nostr) section below for details.
- **Three separate WebSocket processes**: Yjs (document sync), PeerJS (WebRTC signaling), and the Rust backend run as independent services during development, allowing targeted debugging if one layer fails.
- **CRDT-based collaboration**: Yjs resolves concurrent edits deterministically, so multiple lawyers can edit the same document simultaneously without conflicts.
- **Room-based sessions**: Each collaboration session is identified by a room ID; rooms track active participants, shared document state, and WebRTC connections.
- **Multi-persona admin dashboard**: `SuperAdminMain.tsx` is a shared dashboard shell for Super Admin and Paralegal roles (Tech Admin was a third persona here until its removal — see [Escalation & Ticketing](#escalation--ticketing-support-ticket-system)). Tab access is determined by a runtime permissions matrix (`persona_tab_permissions` table) rather than hardcoded role→tab mappings, letting Super Admin configure which tabs each persona can use without code changes. As of the tab-authorization rework, this matrix is a **real backend authorization source** (not merely sidebar visibility), bounded by a hard, code-defined eligibility ceiling — see [Admin dashboard and tab permissions](#admin-dashboard-and-tab-permissions-frontend) below.
- **MLS/Marmot end-to-end encrypted chat**: 1:1 client↔lawyer chat is built on MLS (Messaging Layer Security) over Nostr relays, not the platform's own transport — this superseded an earlier NIP-04/NIP-17 DM-based design (see [MLS/Marmot Chat](#mlsmarmot-chat) below).
- **Account badges (all roles)**: every account gets a server-authoritative "platform badge" (DB record + generated JPEG); Contact Lawyers additionally get a portable Nostr-signed badge. This generalizes an original lawyer-only badge feature — see [Account Badges](#account-badges) below.

### Repository Layout (top level)

This repo is a monorepo, but **`webrtc/` is the only actively developed application**. Be aware of the other top-level entries so you don't waste time in dead ends:

- **`webrtc/`** — the real app (React frontend + `src-rust` Actix backend + `paywall-server`). Almost all work happens here.
- **`db_backups/` and three loose `shared_auto_db_backup_*.dump` files at the root** — real PostgreSQL dumps, ~30 MB each, tracked in git. Not needed to build or run anything; don't add more, and prefer somewhere outside the repo for new ones.
- Older docs list `letter_backend/`, `letter_frontend/` and `webrtc2/` as scaffolding stubs. **They do not exist** and were never tracked — nothing to look at, nothing to avoid.
- **`db/migrations/`** (root) — standalone SQL migrations (e.g. `001_super_admin_approval.sql`), separate from `webrtc/db/dump.sql` which is the full schema loaded at container startup.
- **Root `*.md` files** (`DESIGN.md`, dated issue notes, etc.) — ad-hoc design/status docs. Useful for background but may be stale; trust the code over these. Some formerly-root docs (`PAYMENT-SYSTEM.md`, `PAYWALL_SETUP.md`, and others) have since been reorganized into `webrtc/docs/`, grouped into component subfolders (`auth/`, `nostr/`, `payments/`, `chat-attachments/`, `screening/`, `calendar/`, `video/`, `networking/`) with general/cross-cutting docs staying directly in `webrtc/docs/`. Docs that are purely historical or fully superseded (`problems.md`, `CODEBASE.md`, and others) live in `webrtc/docs/historical_docs/` — see that folder's README and the [Historical & Superseded Documentation](#historical--superseded-documentation) policy below.

### Historical & Superseded Documentation

`webrtc/docs/historical_docs/` (its own [README](webrtc/docs/historical_docs/README.md) has the
full policy) holds documentation that no longer describes current or planned behavior — dated
session/fix logs, design docs superseded by a later architecture, and plans that were explicitly
cancelled or never built. It exists so that history stays readable in the repo instead of being
silently deleted or left to rot in place, actively misleading whoever reads it next.

**Either a human or an AI assistant (Claude, Codex, or any other coding agent) can move a doc
here** once it's confirmed — against the current code, not just the doc's own claims — that the
doc no longer describes reality and isn't being actively maintained. When you do:

1. Move the file into `webrtc/docs/historical_docs/` (flat, no further subfolders).
2. Fix every cross-reference elsewhere in the repo that pointed at its old location.
3. Fix every cross-reference *inside* the moved doc that assumed its old location.
4. If the doc doesn't already explain why it's superseded, add a short note at the top saying
   what replaced it (link the replacement doc if one exists).

**Exception — never move anything out of a `plan-docs/` folder into here.** Both
`docs/plan-docs/` (repo root) and `webrtc/docs/plan-docs/` are gitignored, confidential internal
planning/security docs (e.g. open security advisories). `webrtc/docs/historical_docs/` is
tracked and committed, so moving a `plan-docs/` file into it would accidentally publish
confidential content. If something in `plan-docs/` becomes historical, it stays in
`plan-docs/` and gets annotated in place instead.

Age alone doesn't qualify a doc for this folder — a doc describing a still-open bug or an
in-progress plan stays where it is even if it's old. Only "no longer describes reality, and
isn't trying to" qualifies.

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

# Check TypeScript compilation.
# `tsc -b`, NOT `tsc --noEmit`: the root tsconfig.json is `"files": []` with only project
# references, so --noEmit type-checks an empty program and exits 0 no matter what is broken.
# It concealed two live type errors that were breaking `npm run build`. Treat any historical
# "tsc clean" claim made with --noEmit as unverified.
npx tsc -b

# Run ESLint
npm run lint

# Run all Jest tests
npm test

# Run a single test file by pattern
npm test -- --testPathPattern=SessionPage
# Or run tests matching a name pattern
npm test -- --testNamePattern="authentication"
```

### MLS/Marmot Chat (WASM crate)

`webrtc/mls-wasm` is a standalone Rust crate (NOT part of the `src-rust` Cargo workspace) compiled to WebAssembly for the browser. Rebuild it whenever `mls-wasm/src/**` changes:

```bash
# From webrtc/: rebuild the WASM package into src/mls-wasm-pkg (also runs automatically as part of `npm run build`)
npm run build:mls

# Run its Rust test suite directly (not covered by `cargo test` in src-rust)
cd mls-wasm && cargo test

# Manual verification scripts (real relay round-trips, not part of `npm test`)
npm run verify:mls              # sanity-checks the built wasm-pack output loads
npm run verify:mls-relay        # round-trips a message over live Nostr relays
npm run verify:mls-stale-welcome
npm run verify:mls-reload       # exercises the snapshot export/reload persistence path
```

Jest cannot load the real wasm-pack glue in jsdom, so `jest.config.cjs` maps `mls-wasm-pkg/mls_wasm.js` to a mock (`src/test/mlsWasmMock.ts`) — keep that mock's shape in sync with the real API when you change `mls-wasm`'s public surface.

A stale `src/mls-wasm-pkg` is refused at engine start: `assertWasmUpToDate` in `mlsEngine.ts` throws "MLS engine build is out of date (…) -- run `npm run build:mls`" instead of letting an old build half-work. When the TS starts calling a new wasm method, add it to `REQUIRED_ENGINE_METHODS` there.

### Rust Backend

```bash
cd src-rust

# Build release binary
cargo build --release

# Run dev (with hot reload via `watch` crate)
cargo run

# Run tests. Plain `cargo test` builds ONLY the root package — it silently skips the `paywall`
# member's 19 unit tests and four integration binaries, which is how a broken one went
# unnoticed. Use --workspace. (mls-wasm is not a member at all, see above.)
cargo test --workspace --lib --bins   # unit tests
cargo test --workspace --no-run       # also compiles the *_e2e bins (they need a live DATABASE_URL to run)

# Format and lint
cargo fmt
cargo clippy
```

### Integration & Container Testing

**First time on a machine**, run the setup script — the integration suite needs `webrtc/.env.test`,
which is gitignored (throwaway local-only values, never real secrets) so a fresh clone won't have it:

```bash
# From /webrtc: verifies Docker + Compose v2 + a running daemon, generates .env.test
# with freshly-minted throwaway keys if absent, and pre-builds the backend image
./scripts/setup-docker.sh
```

It only *checks* for Docker, it does not install it — install Docker with the Compose v2 plugin
first, and make sure the daemon is actually running. Re-running is safe: an existing `.env.test`
is left alone and Docker reuses cached layers. See `webrtc/scripts/README.md`.

```bash
# From /webrtc: Run the full Docker Compose stack (DB + backend + Newman) against
# every postman/collections/*.json domain file, one after another
./postman/run-all.sh

# Or run just one domain's collection (matches what a single CI matrix leg runs):
COLLECTION_FILE=tickets.json docker compose --env-file .env.test up --exit-code-from newman --abort-on-container-exit

# Simulate GitHub Actions locally (requires 'act')
act push --secret-file webrtc/.env.test
```

### Database

Migrations live at `db/migrations/` (root level, not `webrtc/db/`, which is a stale snapshot). Follow the idempotent style of existing migrations (e.g., `007_tech_admin_tickets.sql`) using `IF NOT EXISTS` and `DO $$ ... EXCEPTION WHEN ...` patterns.

**Four coordination caveats, all easy to get wrong:**

- **Migration numbers are a sequence shared across concurrent branches, not per-branch.** `db/migrations/` is numbered off `main`, so branches cut from the same point collide by filename (see issue #253, the `015` collision between `ann-dev` and `teammate-a-dev`). Before claiming a number, check what other in-flight branches have already taken — `webrtc/docs/Change-Code-docs.md` records the branch-by-branch allocation table. Content rarely conflicts; filenames do. Renumbering is safe **only before the file merges to `main`** (the renaming branch must also update in-repo references to the old number: doc comments, `dump.sql` mirror sections, and `SHARED_DB_CATCHUP.md`). **Once merged, a migration is frozen**: CD's `deploy-migrate.sh` tracks applied files by *name* in the server's `deploy_migrations` table, so a renamed file runs a second time and an edited one never reaches a server that already ran it — fix forward with a new migration instead. The `migrations` CI job (`webrtc/scripts/check-migrations.sh`) fails any PR that edits or renames a merged migration; moving one unchanged into `db/migrations/archive/` is allowed.
- **Nothing reliably records which migrations a database has, and the table that looks like it does is lying.** Migrations are applied by hand (`psql "$DATABASE_URL" -f db/migrations/0XX_*.sql`), not by a migration runner. The shared LAN dev DB does carry a `_sqlx_migrations` table, but it is a **dead vestige of an abandoned `sqlx migrate` workflow**: as of 2026-09-14 it stops at version 32, was last written 2026-08-05, and is missing rows even inside that range (18–22, 27, 29, 30) — against 64 migration files on disk up to `066`. Trusting it reports `065`/`066` as unapplied when both are demonstrably present. **To check whether a migration landed, look for the thing it created**, not the tracking table:
  ```bash
  psql "$DATABASE_URL" -c '\dt'                            # tables
  psql "$DATABASE_URL" -c '\d+ audit_logs'                 # a CHECK constraint
  psql "$DATABASE_URL" -c '\di idx_notifications_dedupe'   # an index
  ```
  `SQLX_OFFLINE=false cargo check` (after `touch src/main.rs`, or it silently reuses a cached pass) validates every `query!` against the live DB — but only query *shape*. It cannot see constraints, indexes, or defaults, which is exactly where the `audit_logs.category` CHECK breakages hide.
- **A migration alone does not reach CI.** `docker-compose.yaml` mounts only `webrtc/db/dump.sql` into the Postgres init dir; the root `db/migrations/` tree is never applied there. Any schema change must be written **twice** — as a migration (for live DBs) and mirrored into `dump.sql` (for CI and fresh containers). The `migrations` CI job enforces that the two agree: it loads the base branch's `dump.sql`, runs each new migration strictly (and a second time, to prove it re-runnable), and fails the PR if the result's structure differs from the branch's `dump.sql`. Run it before pushing: `bash webrtc/scripts/check-migrations.sh` (Docker + python3, about a minute). Mirroring had silently drifted before it existed — `085_repair_schema_drift.sql` fixes what it found (053's missing `notifications` primary key, 063's id columns, two indexes the test server lacked).
- **Every applied migration updates `webrtc/docs/database/db-design.md` in the same change.** Edit the affected tables so the doc matches the schema after the migration:
  - *New table:* add a `## **`name`** — <purpose>` section under the category it fits, with the Column/Type/Nullable/Default grid, constraint and index bullets, and a `> Note:` saying what the table is for. Take the purpose from the migration's header comment and the code that uses the table. If neither makes it clear, ask whoever wrote or ran the migration; don't guess.
  - *Changed column, constraint or index:* edit the grid row or bullet only. Add no note or description.
  - *Dropped table or column:* delete it from the doc.
  - Update the "Last checked" line, keep the `## **`table`**` heading format, and run `webrtc/docs/database/check-schema-vs-design.py` against a database with the migration applied (usage is in its docstring). It must report no differences apart from `_sqlx_migrations`.

**`db/migrations/archive/` holds migrations 001–084.** Archive a file only once every live database (test VM, production, shared dev DB) has applied it, and move it unchanged: `deploy-migrate.sh` reads only the top level, so nothing in `archive/` ever runs again, and `check-migrations.sh` fails any edit to a merged file. New databases never replay migrations, they load `dump.sql` / `prod-schema.sql`.

The shared LAN dev DB is a third target that lags the migration set; `db/migrations/SHARED_DB_CATCHUP.md` is the runbook for catching it up, including which diffs are deliberately *not* applied because they'd destroy real rows.

After schema changes to the Rust backend:

```bash
cd src-rust
cargo sqlx prepare
```

This updates `.sqlx/` for compile-time query validation.

**Key tables introduced for recent features:**
- `user_invites` (010): invite links for admin-persona account creation, token-based with expiry. Originally Tech Admin/Paralegal; `invited_role` narrowed to `paralegal` only by 045 (see below).
- `admin_persona_profiles` (010): lightweight profile table (name, department) for invite-created Paralegals, distinct from the legacy `tech_admin_submissions` table (dropped by 045).
- `persona_tab_permissions` (013): runtime permissions matrix — which tabs each role can use in the shared dashboard shell. A **real authorization source** (021), not just visibility — see [Admin dashboard and tab permissions](#admin-dashboard-and-tab-permissions-frontend).
- `audit_logs` (012): structured event log for security/compliance (login failures, account creation, escalations, etc.).
- `account_badges` (018): supersedes the lawyer-only `lawyer_badges` — role-agnostic badge table (`badge_type` enum, narrowed over time by migrations 020, 045 and 105 — currently `lawyer`/`paralegal`/`host`). `nostr_event_id` is populated for lawyers only; see [Account Badges](#account-badges).
- `persona_tab_permissions` `badge` tab_key (019): lets Super Admin/Paralegal see their own badge from the shared dashboard shell (the underlying `GET /api/account/badge` is self-scoped by JWT regardless of this matrix).
- `persona_tab_permissions` authoritative (021): forces every pair outside the eligibility ceiling closed, forces every `super_admin` row open, and adds a `CHECK` preventing a `super_admin` row from ever being disabled again. Promotes the matrix from sidebar visibility to a real backend authorization source.
- `audit_logs.category` widened to include `badge` (040): `badge.issued`/`badge.reissued` events were being silently rejected by the `CHECK` — see [Audit logging](#audit-logging).
- `users.deactivated_at` / `deactivated_by_user_id` (022): reversible account deactivation, distinct from hard delete — see [account_lifecycle.rs](webrtc/src-rust/src/components/services/account_lifecycle.rs) and `webrtc/docs/Change-Code-docs.md`.
- `users.country` (113): the account's two-letter country, chosen by the user (helped by the device's location, never stored as a position) through `GET`/`PUT /api/account/country`. It decides Pro Bono: a Certificate of Indigency is a Philippine barangay document, so `create_screening_submission` requires `certificate_key` only when the caller's country is `PH` or unset; elsewhere a `reason` instead. The request keeps `client_country` and `location_check` (whether the device was in the Philippines when asking) for the reviewing lawyer.
- **Removal of the Tech Admin role (045, issue #272 / AD-100)**: drops `users.is_tech_admin`/`is_head_tech_admin`, the `tech_admin_submissions` and `ticket_escalation_history` tables, and the in-platform ticket board columns on `support_tickets` (status/assignee/escalation/due_date/needs_attention). Existing tech_admin accounts and invites are converted to `paralegal`, never deleted. Adds `support_tickets.github_issue_url` / `github_issue_number` / `github_delivery_status` / `github_delivery_attempts` / `github_next_attempt_at` / `github_last_error` for the new outbox worker — see [Escalation & Ticketing](#escalation--ticketing-support-ticket-system).
- `users.role` (077, contract 086): one `client`/`lawyer`/`paralegal`/`tech`/`host` value (varchar + CHECK, not a Postgres enum) replacing the three booleans `is_lawyer`/`is_paralegal`/`is_super_admin`, which 086 dropped together with the sync triggers. API responses still emit derived `is_lawyer`/`is_super_admin` next to `role`. A paralegal or Host cannot also apply as a lawyer (409 `ROLE_CONFLICT`).
- `lawyer_profiles` / `lawyer_payment_methods` (078): lawyer-only data (fee, pro bono limit, BTCPay/NWC/bolt12/on-chain wallet settings) moved off `users`; the nine `lawyer_id` foreign keys point at `lawyer_profiles(user_id)`. `lawyer_payment_methods` is lazy (a row exists only once something is configured), so readers `LEFT JOIN` it. The old `users` columns were dropped by 086.
- `lawyer_approval_requests` (079): the lawyer-approval workflow (`approval_status`, `rejection_feedback`, `reviewed_at`, `live_check_photo`), one row per lawyer (`UNIQUE (user_id)`). **Only lawyers have an approval state.** `previously_approved` moved onto this table too (082): a one-way latch on a lawyer's approval that the inactive-lawyer cleanup reads; a client promoted to lawyer starts false. Since 111 it also keeps why a verification was revoked (`revoked_reason` `inactive`/`host_revoked`/`lost_device`, `revoked_note`, `revoked_at`), which the lawyer's own `GET /api/lawyer_verification/status` returns while revoked. Clients, paralegals and the Host have no row, so **readers must not `COALESCE(..., 'approved')` by hand**: join the view `account_approval`, which reads 'approved' for non-lawyers but 'pending' for a lawyer whose row is missing (fail closed). The paralegal login gate on `pending`/`rejected` was deleted -- nothing could write those states to a paralegal. Registration and `user_promote` create the user, profile and request in one transaction, because the sync trigger first copies the user's column default ('approved') into the request row.
- `slot_payments` (080): how a booking was paid (`payment_tier`, `lightning_payment_hash`, `payment_proof_key`, `invoice_id`, `onchain_payment_id`), 1:1 with `lawyer_time_slots` and only present when at least one is set -- a pro bono booking has no row, so readers `LEFT JOIN`. `add_booked_slot` writes the slot and its payment in one transaction, so the unique indexes on `invoice_id` / `onchain_payment_id` (the replay guard: one payment cannot fund two bookings) abort the whole booking with 409. Refund eligibility (`services/refunds.rs`) reads it: a proof key or a `lud16_manual_confirm` / `external_zap_only` tier means no `refund_requests` row. The paywall's own `payment_tier` / `invoice_id` are on `invoices`, a different table. The public slot list deliberately returns these fields as null. 087 dropped the five old columns from `lawyer_time_slots`.
- Role vocabulary rename `super_admin` -> `host` (081 stage A, 100 stage B, **105 stage C -- complete**): the role is `host` everywhere it is a *value* -- `users.role`, the JWT `role` claim, the tab matrix, badges, tickets -- and every role CHECK accepts `host` alone (plus the inert `tech`, granted nothing). **Never compare a role to the literal `"super_admin"`** -- use `structs/roles.rs` (`is_host_role`, `is_session_role`, `HOST_ROLE`). A token or refresh cookie still carrying `super_admin` is no longer a session: the refresh answers 401 and the browser shows the login page (one challenge-response mints a `host` token). What deliberately stays `super_admin` is not a role value but the browser's frozen **context key**: the `X-Auth-Context` header, the `refresh_token_super_admin` cookie name, the `accountInfo.super_admin` localStorage key, and `AuthContextRole`/`TAB_ELIGIBILITY` in `tabCatalog.tsx`; `normalizeWireRole` in `Utils/AuthContext.ts` translates `host` onto that key, and the parity test applies the same mapping to the Rust ceiling. The URLs are `/host/*` (pages) and `/api/host/*` (API); old `/superadmin/*` page URLs redirect via `Routes/LegacyHostRedirect.tsx`, and the old `/api/superadmin/*` paths no longer exist.
- Contract migrations (084-087, **Deploy 2**): 084 drops the `approval`/`tickets` compatibility views, `referrals.booking_id`, `lawyer_practice_areas.practice_area` and `invoices.platform_wallet`; 085 makes `probono_requests.client_id`, `case_documents.matter_id` and `referrals.matter_id` NOT NULL (falling back to a NOT VALID CHECK, with a NOTICE, if legacy rows remain -- it never deletes data; the shared dev DB's one-off cleanup is `db/one-off/2026-10-02-legacy-rows.sql`) and drops `case_documents.lawyer_id` (ownership is `matters.lawyer_id`); 086 drops the `users` sync triggers and 16 legacy columns; 087 drops the five payment columns from `lawyer_time_slots`. **Rule they follow: code that stops using an old structure ships in an EARLIER deploy than the migration that drops it**, so the previous release's image (the rollback target) still runs against the new schema.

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
├── mls-wasm/                        # Standalone Rust crate (NOT in src-rust's workspace) — MLS/Marmot chat engine compiled to WASM via wasm-pack; output lands in src/mls-wasm-pkg/
├── db/
│   ├── dump.sql                    # CI fixture: schema + 131 real users' data. NEVER deployed
│   └── schema.sql                  # what a DEPLOYMENT loads — same structure, no personal data
│                                   # (generated: `python3 scripts/make-schema.py`)
├── scripts/
│   ├── setup-docker.sh             # One-time local setup for the integration suite (generates .env.test)
│   └── README.md                   # What that script does and when to re-run it
│                                   # NOTE: older docs reference a switch-env.sh here. It does not exist.
├── postman/
│   ├── collections/                # One collection file per route domain (auth, tickets, invites, ...)
│   ├── run-all.sh                  # Runs every domain collection locally, sequentially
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

## Roles and Admin Personas

The system supports four user roles, two of which are admin/staff personas accessible via the shared dashboard. (A fifth role, Tech Admin, existed until its removal in issue #272 / AD-100 — see [Escalation & Ticketing](#escalation--ticketing-support-ticket-system).)

| Role | Account Creation | Dashboard | Key Responsibilities |
|------|------------------|-----------|---------------------|
| **Client** | Self-register | Client home | Book lawyers, submit certificates of indigency |
| **Lawyer** | Self-register or client upgrade | Lawyer home | Accept cases, edit collaborative documents, screen indigency certificates (assigned to them) |
| **Super Admin** | DB-seeded only | Host Dashboard (all tabs) | Approve/reject lawyers, manage paralegals, configure tab permissions, view audit logs |
| **Paralegal** | Super Admin invite only | Host Dashboard (lawyers, schedule) | Screen/investigate lawyer applications & affidavits |

**Important design note on Paralegal**: Paralegals are granted access to the existing Super Admin queue at `/host/lawyers` ("Investigation of Lawyer" + affidavits) rather than the per-lawyer-owned `/lawyer/screening` route. This is intentional — the per-lawyer queue is owned by individual lawyers for their own submissions; paralegals perform firm-wide vetting. This access is granted through the tab-authorization matrix (see [Admin dashboard and tab permissions](#admin-dashboard-and-tab-permissions-frontend)) rather than a bespoke ownership model — `paralegal` sits in the `lawyers` eligibility ceiling alongside `super_admin`, so the same guard (`tab_decision`) covers both roles.

**There is no longer a firm-wide certificate-of-indigency queue.** `dedf7e6` removed the `certifications` tab, the `/superadmin/screenings` routes, and the `require_tab_certifications` guard, because indigency screening became lawyer-owned: submissions go to the assigned lawyer's own `/lawyer/screening` queue. Docs or code referring to "Eyeball of Certifications" describe the removed surface.

## Why Nostr?

MoreInLaw - Online uses [Nostr](https://nostr.com) (Notes and Other Stuff Transmitted by Relays) for **identity** and **lawyer profile storage**. This is a deliberate architectural choice:

1. **Identity (authentication)**: Users have a keypair (public key `npub`, private key `nsec`). Login works via challenge-response: server issues a challenge, client signs it with their private key, server verifies the signature. No passwords, no private keys ever sent to the server.

2. **Profile data (lawyer profiles)**: Instead of storing lawyer profiles in PostgreSQL, they're published as Nostr kind-0 events to public relays. When lawyers update their profile (name, bio, address), the frontend publishes the event and Nostr relays distribute it. When the "Available Lawyers" page loads, it fetches approved lawyer `npub` values from the backend, then subscribes to Nostr relays to fetch their profile data. This means **lawyers own their profile data**—it's not locked in MoreInLaw - Online's database.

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
- **TURN relay (coturn)**: A self-hosted relay for participants who can't be reached directly — most often someone on mobile data behind Carrier-Grade NAT. Runs as one more container on the same GCP VM (`webrtc/coturn/turnserver.conf` for policy, the `coturn` service in `docker-compose.deploy.yaml` for the environment-specific flags, since coturn's config file cannot read env vars). Credentials are short-lived and minted per user by `src-rust/.../api/turn.rs`; the shared secret never reaches the browser. See caveat 7 under [Important Caveats](#important-caveats) for how it interacts with ICE and the diagnostics.
- **Capture vs encoder are budgeted separately**: resolution/frame rate are requested once at `getUserMedia` via `src/components/Utils/buildVideoConstraint.ts` (**never** through `applyConstraints` on a live track — that renegotiates camera hardware and can black-frame on mobile), while `videoEncodingProfile.ts` caps bitrate and scales the *encoder's* input by peer count. The mesh means each device encodes one stream per peer, which is what the 5-participant room cap exists to bound — participant count is an architectural limit, not a tuning problem.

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
   - `Claims` struct contains `role` (free-text string) and other session metadata (`approval_status`, `jti`). It no longer carries an `is_head` flag — that existed only for the Head Tech Admin concept, removed with the Tech Admin role (issue #272 / AD-100); already-issued tokens carrying the old field still decode fine, since `Claims` ignores unknown JSON keys.

3. **Protected routes**: `ProtectedRoute` component checks token validity and redirects to login if needed. Supports `allowedRoles` prop to gate by role, and a `requireApproved?: boolean` prop for lawyers specifically (see point 6 below). This frontend gating is a routing hint only — the real security boundary is always the backend guard.

4. **User roles and account creation**:
   - **Client** & **Lawyer**: Self-register via UI or client-initiated upgrades. Lawyer accounts may require Super Admin approval (configurable).
   - **Super Admin**: Database-seeded only; no self-registration.
   - **Paralegal**: Account creation is **invite-only**, initiated by Super Admin via `/host/accounts`. Super Admin generates an invite link, new hire opens it and generates their own keypair client-side (`POST /api/invites/redeem`), landing immediately logged in. Token expires after ~7 days (`INVITE_TOKEN_TTL_HOURS` env var) or can be manually revoked. (Tech Admin used the same invite flow until that role was removed — issue #272 / AD-100; migration 045 converts every existing tech_admin account and unredeemed invite to `paralegal`.)

5. **Login is being consolidated via a unified endpoint**: `authentication/unified_auth.rs`'s `verify_unified_login` (`POST /api/login/verify_unified`) resolves the caller's role from their `users` row rather than from which endpoint was called (`gate_and_issue_session()` / `resolve_role()`, precedence `super_admin > paralegal > lawyer > client`). The legacy per-role `verify_*_login` endpoints remain as thin compatibility wrappers, not removed.
6. **Lawyer role claim does not imply approval — every sensitive endpoint checks approval separately**: `verify_lawyer_login` (`authentication/lawyer_auth.rs`) always issues a full `lawyer`-role JWT at login regardless of approval state, returning `status: "pending_approval"` or `status: "rejected"` (with `rejection_feedback`) instead of denying login — this lets a pending/rejected lawyer reach `/profile` to see their status and resubmit. Because the JWT alone no longer proves anything privileged, **`require_approved_lawyer_role`** (not the older `require_lawyer_role`) guards every privileged lawyer endpoint (bookings, badge, approvals, affidavit/certificate decisions, unavailable-slot management), backed by a real DB check of `role = 'lawyer'` joined to a `lawyer_approval_requests` row with `approval_status = 'approved'` (an inner join, so a lawyer with no row is simply not approved) rather than trusting the JWT's snapshot. The middleware calls **`is_approved_lawyer_cached`**, which fronts `is_approved_lawyer(pool, user_id)` with a permanent, insert-only cache. That needs no TTL because `approved` is terminal — `reject_lawyer` refuses to reject an already-approved lawyer — so a cached `true` can never go stale, and a not-yet-approved lawyer is never cached, so they still hit the DB on every request until approval happens once. `GET /api/lawyers/my-approval-status` (`api/approval_status.rs`) is the bearer-authed, self-scoped endpoint the frontend polls for status + feedback; the older public `GET /lawyers/approval-status` (npub-keyed) intentionally returns bare status only, to avoid being a per-npub content oracle.
   - **Resubmission after rejection is capped at `MAX_AFFIDAVIT_ATTEMPTS = 3`** (`api/affidavit_screening.rs`, mirrored in `AffidavitStatus.tsx` for UI messaging only — enforcement is server-side). A linked resubmission runs inside a transaction holding a Postgres advisory lock (`pg_advisory_xact_lock`, classid `ADVISORY_LOCK_CLASS_AFFIDAVIT_CAP`) across counting prior attempts, resetting the lawyer's `lawyer_approval_requests.approval_status` from `rejected` back to `pending`, and inserting the new submission — this avoids a race where two rapid resubmissions both pass the cap check. Exceeding the cap returns `ApiError::ConflictWithCode(msg, "RESUBMIT_LIMIT_REACHED")`.

### Backend API

- **Base URL**: `VITE_API_URL` (typically `https://localhost:6969`)
- **Client**: Axios instance in `src/components/Utils/apiClient.ts`
- **Endpoints**: Documented in Postman collections (`postman/collections/*.json`, one file per route domain)
- **Auth**: JWT passed in `Authorization` header; Rust backend validates and extracts `user_id`, `role`
- **Claims extraction**: the preferred pattern in new handler code is taking `claims: Claims` directly as a handler function parameter, via `Claims`'s `FromRequest` impl (which reads what `bearer_auth_middleware` inserted into request extensions). `authentication::global_auth::claims_from_req(req: &HttpRequest) -> Result<Claims, actix_web::Error>` is the older, now `pub(crate)`-only helper — still used inside `middleware::from_fn` guards that run before extraction, but not for new handlers.
- **Role guards**: Several patterns exist in the codebase:
  - **Actix middleware** (`require_super_admin_role`, `require_lawyer_role`, `require_approved_lawyer_role`, `require_chat_participant`): Wrap route scopes with `.wrap(from_fn(require_super_admin_role))` — these must be registered *before* `bearer_auth_middleware` in the route definition (see `main.rs` for the ordering caveat). `require_approved_lawyer_role` (`authentication/lawyer_auth.rs`) is stricter than `require_lawyer_role` — see point 5 under [Authentication & Authorization](#authentication--authorization) above; use it, not the plain role check, for any endpoint an unapproved lawyer must not reach. `require_chat_participant` (new `authentication/chat_auth.rs`) guards `/api/chat/*` and the `/ws/dm/{peer_npub}` upgrade via `chat_access_allowed()`, and every path that opens or messages a conversation checks the *peer* too via `resolve_chat_peer()`. Both sides must pass `chat_party_of()`, read from the `users` row rather than the token (every account "holds" the client role, so a token's role proves nothing): an active client or approved lawyer may chat with any other (client↔client and lawyer↔lawyer included); staff, pending/rejected lawyers and deactivated accounts are denied. An unknown npub and an ineligible one get the same 403, so the endpoint can't be used to probe which npubs exist.
  - **Inline function guards**: Called inside handler functions after claims are extracted. Prefer inline guards when multiple roles have permission (e.g., super_admin overrides a persona-specific check) to avoid middleware chain complexity.
  - **Tab-authorization guards** (`authentication::tab_guard::require_tab_access` / `require_any_tab_access` inline, or `require_tab_lawyers`/`require_tab_schedule` as middleware — those two are the only tab middlewares that exist): consult the `persona_tab_permissions` matrix rather than a fixed role list — see [Admin dashboard and tab permissions](#admin-dashboard-and-tab-permissions-frontend). Use these for any endpoint that backs a Host Dashboard tab; use the plain role guards above for everything else.

### Error Handling Contract (mandatory)

`.github/instructions/error-handling.instructions.md` defines required, codebase-specific error patterns for all Rust backend (`src-rust`, `paywall-server`) and frontend (`src/**/*.ts(x)`) code. **Read it before editing those files.** Key rules:

- **Single JSON error shape** for every error response: `{ "error": "<human message>", "code": "<MACHINE_CODE>", "details": {} }`. `error` is always present and safe to display; `code` is an optional slug for frontend branching (e.g. `CHALLENGE_NOT_FOUND`, `INVALID_SIGNATURE`); `details` must never contain stack traces or raw SQL. `ApiError::ConflictWithCode(msg, code)` (409) is the pattern for a conflict with a custom machine code (e.g. `RESUBMIT_LIMIT_REACHED`) — reach for it instead of adding a bespoke one-off variant. Malformed/missing JSON request bodies are normalized to this same shape via `web::JsonConfig`'s `json_error_handler` in `main.rs` (not Actix's default plain-text response).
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

### MLS/Marmot Chat

1:1 async chat between a client and their lawyer (`LawyerMessages.tsx`/`ClientMessages.tsx`, outside the video room) can be **end-to-end encrypted** using MLS (Messaging Layer Security) over Nostr relays — this is a distinct system from the in-room session chat below. Full write-up: `webrtc/docs/chat/mls-chat-architecture.md`.

**This is the default.** The transport is chosen at build time by `CHAT_TRANSPORT` (`src/config/api.ts`, from `VITE_CHAT_TRANSPORT`), with three modes (`useChat.ts` hook dispatches between them):
- **`"mls"` (default — unset *or unrecognized* falls back here)** — the MLS/Marmot stack described below (`MlsChatSocket`). Genuinely E2E. An unrecognized value resolves here rather than to `"websocket"` on purpose: a typo in a deploy env must not silently downgrade privileged client communications to a transport the platform can read.
- **`"websocket"`** — the original WebSocket+Postgres transport (`ChatSocket`, backend `websockets/chat.rs` + `api/chat.rs`). **Not end-to-end** — see [Chat encryption at rest](#other-backend-services) below, this is the transport that AES-256-GCM section describes. Must be asked for by name.
- **`"nostr"`** — NIP-17 gift-wrapped DMs (`NostrDmSocket`), an earlier E2E design, superseded by MLS but kept working (see `webrtc/docs/chat/chat-architecture-decision.md` → `chat-marmot-decision.md` → `chat-marmot-epic.md` (all now in `webrtc/docs/chat/`) for the pivot history).

`"mls"` works with a private-key login **and** a NIP-07 extension login; the legacy `"nostr"` mode still needs the nsec. Everything in MLS chat that needs the account key (signing the mailbox key, sealing/opening invitations, attachment Blossom auth, the logout mailbox deletion) goes through one `ChatSigner` (`chatSigner.ts`, chosen per login by `chatSignerAccount.ts`); the wasm engine holds only the public key and returns its key package unsigned. An extension user needs NIP-44 support and the extension set to the signed-in account. `VITE_CHAT_EXTENSION_SIGNER=false` turns extension chat off. Details: "Signing: private key or extension" in `webrtc/docs/chat/mls-chat-architecture.md`. The rest of this section describes the `"mls"` mode specifically.

- **Where the crypto happens**: `webrtc/mls-wasm` — a standalone Rust crate (not in the `src-rust` workspace) built on `mdk-core` (MIT-licensed Marmot Development Kit) + `OpenMLS`, compiled to WASM via `wasm-pack`. Deliberately built on the MIT `mdk-core` toolkit rather than the AGPL `whitenoise-rs` app core, to avoid AGPL license contamination in a proprietary product.
- **One engine per logged-in user, not per conversation**: `mlsEngineShared.ts`'s `getSharedMlsSession()` holds every conversation for that user in a single in-memory engine.
- **One tab per account, several devices**: chat runs in one browser tab per account (`src/components/Chat/chatTabLock.ts`, a Web Lock). Other tabs show "Chat is open in another tab." and "Use it here" moves it, because two tabs on the same keys would overwrite each other's snapshot and lose messages. Across devices, a new 1:1 room includes every device of both people. Two build-time switches, both default `true` and set as build args in `Dockerfile.frontend`, can each be turned off without a code change: `VITE_CHAT_MULTI_DEVICE` (`false`: build from the other person's newest key only) and `VITE_CHAT_OFFLINE_DELIVERY` (`false`: both people must be online). Details: "Several devices, one tab per account" in `webrtc/docs/chat/mls-chat-architecture.md`.
- **Persistence via IndexedDB snapshot export**: the vendored storage layer (`mls-wasm/src/storage/`, copied from the upstream MLS library since it didn't ship save/restore) exposes `export_snapshot_bytes()` / snapshot-restore; the JS side (`mlsEngine.ts`, `mlsStateCache.ts`) persists the whole engine state to IndexedDB (one row per npub) and rebuilds it on page reload instead of starting empty. If you're debugging "chat works but history disappears on reload," start here — this exact bug (welcome/invite IDs reused from a placeholder, plus reconnect never re-hydrating history into the UI) was already found and fixed once; see `webrtc/docs/chat/persistence-explained.txt`.
- **The backend never sees message content** — not plaintext, not ciphertext. `src-rust/src/components/api/chat.rs` only tracks that two accounts have a conversation (`conversations(user_a_id, user_b_id)`), never what was said. Nostr relays are dumb pipes for encrypted blobs.
- **Known gaps** (per the architecture doc, not yet hardened): IndexedDB stores MLS private key material in plaintext (no at-rest encryption yet); a device has only the messages sent after it joined a room (earlier history stays on the devices that received it); old key packages/invites accumulate on public relays since Nostr has no delete.
- **Relevant files**: `mlsEngine.ts`, `mlsEngineShared.ts`, `mlsChatSocket.ts` (handshake + history replay), `mlsTransport.ts` (relay I/O), `mlsStateCache.ts` (IndexedDB), `chatCache.ts`. Jest mocks the wasm-pack output via `mlsWasmMock.ts` (see [MLS/Marmot Chat (WASM crate)](#mlsmarmot-chat-wasm-crate) above for build/test commands).

### Account Badges

Every **vouched-for** role — Contact Lawyer, Paralegal, Super Admin — gets a **platform badge**: a server-authoritative PostgreSQL record (`account_badges` table, migration 018, closed enum narrowed by migrations 020 and 045) plus a generated JPEG. **End-users do not get a badge** (removed 2026-07-24 — self-registration vouches for nothing, so the badge attested no real standing); **Tech Admin no longer does either**, that role having been removed entirely (issue #272 / AD-100 — existing tech_admin badges are relabelled `paralegal` and revoked by migration 045, then reissued correctly on the account's next login). Contact Lawyers additionally get a **Nostr badge**: a Host-signed, relay-portable, addressable (kind 30777, parameterized-replaceable) custom event, published to public relays and cryptographically verifiable against the issuing Host's key; internal/privileged roles are never broadcast to public relays at all. This generalizes an original lawyer-only badge feature (`lawyer_badges`, superseded by `account_badges`). Full spec: `webrtc/docs/badges/lawyer-badge-architecture.md`.

- **Issuance is tied to existing account-lifecycle touchpoints, never a client-supplied field**: lawyers get theirs in `approve_lawyer()` on Super Admin **or Paralegal** approval; Paralegal at `redeem_invite()` (the invite token itself is the trust gate) with a lazy `_if_absent` backfill on login for accounts that predate the hook; Super Admin is seeded/lazy on first login (same `_if_absent` helper). Badge generation is **best-effort and non-fatal** — a failure here must never block the underlying account action.
- **Storage**: the badge image is a base64 `data:image/jpeg;base64,...` string in a `TEXT` column (same pattern as `profile_pic_url`, `affidavit_key`), not a blob store. S3 is disabled in production; object storage is migrating to GCS, not being re-enabled on S3 — the badge migration path is base64 → GCS object key in the same column, no new storage infra.
- **Nostr kind is proprietary and the federation is intentionally closed** — not a NIP-58 migration candidate. The Global Server Directory and lawyer multi-homing are designed to work only between MoreInLaw - Online instances (including white-labelled ones under a firm's own branding), so a kind third-party Nostr apps don't recognize is a feature, not a gap. The Global Server Directory itself now ships as kind 30778 (`services::nostr_org_directory`), a **maintainer-signed** ("this npub is a legitimate Host") org directory entry — completing the two-tier signing model alongside the Host-signed kind-30777 badge. See `webrtc/docs/badges/host-setup.md` for the env vars a new Host sets (`HOST_ORG_SLUG`/`_NAME`/`_URL`) and how to publish one.
- **Lawyer badge issuance is server-side only, from `approve_lawyer()`** — `services::badge_issuance::attempt_account_badge()` (platform layer) and `services::nostr_badge::publish_lawyer_badge()` (Nostr layer, Host-signed, `HOST_OPERATOR_NSEC`) fire together from that one chokepoint. There is no client-callable signing endpoint.
- **Relevant files**: `badge_generator.rs` (`generate_badge_image()`, 800×500 JPEG, per-role label/accent), `api/badge.rs` (`GET /api/account/badge`, self-scoped by JWT; `GET /api/lawyers/badge` kept as a thin alias), `badge_issuance.rs`, `nostr_badge.rs`, frontend `src/components/Badge/AccountBadgePage.tsx` + `ProfileSettings/components/ProfileBadge.tsx` (both lawyer/staff-only — no client access).

### Other backend services

- **Chat encryption at rest** (`message_crypto.rs`): backs the 1:1 client↔lawyer DM's **opt-in** `"websocket"` transport (see [MLS/Marmot Chat](#mlsmarmot-chat) above — `CHAT_TRANSPORT`, which defaults to `"mls"`), not the in-room session chat. Dead code on a default build; it exists for a deployment that deliberately asks for a platform-readable DM chat. Messages are stored as AES-256-GCM ciphertext + per-message nonce (`chat_messages.content_ciphertext` / `content_nonce`). The server holds the key (`CHAT_ENCRYPTION_KEY`, 32-byte hex) and decrypts on demand. **This is NOT end-to-end** — the platform can read this chat (for compliance/audit export) whenever `CHAT_TRANSPORT` isn't `"nostr"`/`"mls"`.
- **In-room session chat transport** (the `Chat/ChatSidebar` shown during a live video/document session, `Chat.tsx`) is a **separate** system from the 1:1 DM chat above, controlled independently by `ROOM_CHAT_TRANSPORT` (`VITE_ROOM_CHAT_TRANSPORT`): **`"mls"` (default, including unset)** reuses the same Marmot/MLS stack as the DM chat (`roomMlsManager.ts`), fanning pairwise E2E-encrypted lines out to every other current room participant — genuinely E2E, backend never sees content. This is the firm's policy for room chat and the live path, **not** a staged opt-in. **`"yjs"`** is the original shared `Y.Array` over the Yjs WebSocket, kept working as an explicit opt-out for rollback/staged testing only — no real encryption beyond transport TLS, and not persisted through `message_crypto.rs`/`chat_messages` at all. The sibling `CHAT_TRANSPORT` above now defaults to `"mls"` too, so both surfaces are E2E unless a deployment explicitly opts out; the two switches stay independent so either can be rolled back on its own.
- **Badge generation** (`badge_generator.rs`): renders lawyer verification badges as images — see [Account Badges](#account-badges) above.
- **Payments**: beyond the Lightning `paywall-server`, the main backend has a **BTCPay on-chain** flow (`btcpay_onchain_payments`, `invoices` tables). Timestamps here use `chrono::DateTime<Utc>` / `timestamptz`.

### Escalation & Ticketing (support ticket system)

The `support_tickets` table and the `/api/tickets` endpoint provide a Debian-`reportbug`-style
issue-filing system. **There is no more in-platform ticket board** — no claim/unclaim/resolve/
reassign/escalate/due-date workflow, and no Tech Admin role to operate one. Issue #272 / AD-100
removed that whole surface: every ticket is instead filed as a **GitHub issue**, and the row
exists purely for audit/traceability.

- **Universal filing**: Any authenticated role (`client`, `lawyer`, `paralegal`, `super_admin`) can create a ticket via `POST /api/tickets` with a title, body, and severity (`critical`/`grave`/`serious`/`normal`/`minor`/`wishlist`). The `reporter_role` is automatically bound from the caller's JWT role (never client-supplied). The handler returns immediately after the INSERT — it never blocks on GitHub.
- **Diagnostic context**: Auto-collected metadata (browser/OS info, current route, recent console errors, app version) is attached as `diagnostic_context` (JSONB) by the frontend `EscalationWidget`.
- **Attached logs**: `support_tickets.attached_logs` (JSONB, migration 029) additionally snapshots `{mode: "latest_error"|"last_20", collected_at, client: [...], server: [...]}` server-side at ticket creation only. Server-side entries come from `services/log_ring_buffer.rs`, an in-process bounded WARN+ tracing-layer buffer wired into `main.rs::init_logging()`. Gated by `ESCALATION_INCLUDE_LOGS` (default true, kill switch) and `TICKET_LOG_BUFFER_LEVEL`. The older `log_text` column (migration 007) is untouched and still used by pre-existing tickets.
- **GitHub issue outbox** (`services::github_issue_outbox`, `services::github_issue`): a background worker polls `support_tickets` for rows with `github_delivery_status IN ('pending', 'failed')`, claims a batch (`FOR UPDATE SKIP LOCKED`, safe under multiple backend replicas), and files each as a GitHub issue via `HOST_GITHUB_TOKEN` + `HOST_GITHUB_REPO_URL` (the deprecated `MAINTAINER_GITHUB_TOKEN` name is still read as a one-release fallback). Labels are derived from severity + reporter role + whether server logs are attached (`github_issue::labels_for`); the issue body names the ticket id for two-way traceability, and `support_tickets.github_issue_url` records the result. Retries use exponential backoff up to `GITHUB_OUTBOX_MAX_ATTEMPTS` (default 8), and a row that exhausts retries (or hits a permanent error like a bad token/repo) is marked `abandoned` rather than retried forever. **Self-disables** (logs and never spawns) when the token/repo aren't configured — this is deliberate, not a bug: it's what keeps CI and dev environments without a real GitHub destination from ever filing real issues.
- **What predates the outbox**: rows created before migration 045 are backfilled to `github_delivery_status = 'skipped'` (or `'delivered'` if they already carried a hand-escalated `escalation_reference_url`), specifically so the worker's first sweep doesn't flood the repo with one issue per historical ticket.

### Audit logging

A lightweight audit log (`audit_logs` table) tracks security-relevant and operational events for compliance/debugging:

- **Write pattern**: `log_event(pool, params)` in `services/audit_log.rs` is fire-and-forget (swallows its own errors) so logging can never break a request.
- **Instrumentation**: Focused on a few high-signal events: `auth.login_failed` (bad signature/not found), `account_admin.invite_created`/`invite_redeemed`, `account_admin.tab_permissions_updated`, `badge.issued`/`badge.reissued`, `ticket.github_issue_created`/`ticket.github_delivery_abandoned` (the GitHub outbox worker — see [Escalation & Ticketing](#escalation--ticketing-support-ticket-system)). The older `ticket.escalated`/`sla.ticket_flagged` events were emitted by the deleted ticket board and SLA worker respectively; they no longer fire, but the `sla` category value is left in the CHECK below rather than churned out for no functional gain.
- **`category` is a free-text `&str` in Rust but a DB `CHECK` constraint** — currently `auth`, `account_admin`, `ticket`, `sla`, `badge`, `session`, `attachment`, `other`. Nothing enforces the two stay in sync, and because writes are fire-and-forget, **a category missing from the constraint silently drops the event** and surfaces only as an `[AUDIT] failed to write audit log entry` ERROR line. Adding a new category means a migration **and** the mirrored `CHECK` in `webrtc/db/dump.sql` — CI loads only `dump.sql`, so a migration alone won't fix CI.
- **This CHECK has been broken three times, twice by the same pattern.** Every migration that touches it does `DROP CONSTRAINT` then `ADD CONSTRAINT` with a full literal list, so whichever runs last silently discards categories it doesn't know about. `badge` was added in code without the constraint (fixed by 040). Then `055` added `session` and `061` added `attachment` from two different branches, each dropping the other's value — and since migrations replay in `sort -V` order, `061` won and `session` was dead on every fresh database until `065` restored the union. If you widen this list, **write the full union of every category any branch emits**, and check no in-flight branch is editing it at the same time.
- **Query**: `GET /api/audit_logs` (gated to `paralegal`/`super_admin`) returns paginated, filterable rows by category/severity.
- **Frontend**: `ServerLogsPage.tsx` displays audit logs in a table, gated to the appropriate roles.

### Calendar (frontend)

`src/components/Calendar/` is a reusable calendar component built on **`@event-calendar/core`** (not FullCalendar, and not the `react-big-calendar` some older docs mention — neither is a dependency), with holiday blocking (`holidays.ts`), geolocation, and **UTC-normalized** date handling (`timezone.ts`) — booking times are stored/compared in UTC. This is actively developed; prefer it over older ad-hoc calendar code. Used by Super Admin and Paralegal in the dashboard shell: `LawyerScheduleOverview` mode (lawyer availability/booked slots, read-only). The Tech Admin ticket-deadline calendar mode (`TicketDeadlineCalendar`) was removed along with that role and its ticket board — issue #272 / AD-100.

## Development Caveats & Patterns

### Environment Setup

1. **Node version**: Pinned in `.nvmrc`; use `nvm install && nvm use`
2. **mkcert for HTTPS**: Run `mkcert localhost 127.0.0.1 ::1` in `webrtc/` to generate `localhost+2.pem` and `localhost+2-key.pem`
3. **.env file** required in `webrtc/`:
   - `VITE_API_URL`, `VITE_WS_URL_QUILL`, `VITE_WS_URL_PEER`: Point to your local servers
   - `JWT_SECRET`: Shared with Rust backend (must match for token validation)
   - `FRONTEND_BASE_URL`: Base URL for generating invite links (e.g. `http://localhost:5173` in dev)
   - AWS credentials (if using S3 uploads)
4. **Backend-only env** (Rust `src-rust`, not `VITE_`-prefixed): `DATABASE_URL`, `JWT_SECRET`, `AUTODRAFTER_SECRET`, `USE_HTTPS`, `LOG_FORMAT`. For AI screening + chat encryption also: `CHAT_ENCRYPTION_KEY` (32-byte hex, **required** — startup asserts it), `SCREENING_MODEL_DIR`, and the worker tunables `SCREENING_*` / `AFFIDAVIT_*` (`_WORKER_POLL_MS`, `_MAX_CONCURRENCY`, `_INFERENCE_TIMEOUT_SECS`). See [AI Screening & Background Workers](#ai-screening--background-workers-rust-backend). For account invites: `INVITE_TOKEN_TTL_HOURS` (default 168, one week). **First boot** — `BOOTSTRAP_SUPER_ADMIN_NPUB`: a database created from `webrtc/db/schema.sql` has no accounts, and Super Admin is the only role that can invite paralegals or configure the instance. Set it to the host's own npub before the first `up`; it is ignored once any super admin exists, so it is not an escalation path. **PAYMENT_GATE** — `PAYMENTS_ENABLED` (paywall crate, default **off**): while unset, `generate_invoice` and `generate_onchain_payment` refuse with 503 `PAYMENTS_DISABLED` and a pro bono code is the only route to a booking. Check/confirm/refund stay open so payments taken earlier still settle. The frontend half is `VITE_PAYMENTS_ENABLED`; `grep -rn PAYMENT_GATE` lists every call site. For the GitHub issue outbox (see [Escalation & Ticketing](#escalation--ticketing-support-ticket-system)): `HOST_GITHUB_TOKEN` / `HOST_GITHUB_REPO_URL` (optional — the worker self-disables if unset; `MAINTAINER_GITHUB_TOKEN` still read as a deprecated fallback for one release), `GITHUB_OUTBOX_POLL_MS` / `GITHUB_OUTBOX_BATCH` / `GITHUB_OUTBOX_MAX_ATTEMPTS`, `ESCALATION_INCLUDE_LOGS` (default true, kill switch for attaching log snapshots to new tickets) / `TICKET_LOG_BUFFER_LEVEL` (in-process WARN+ ring buffer level). For the tab-authorization matrix: `TAB_ACCESS_REFRESH_SECS` (default 60 — how often the in-memory `TabAccessCache` reconverges with the DB; a PUT to the matrix also triggers a synchronous reload on the process that served it). For HTTPS (`USE_HTTPS=true`): `TLS_CERT_PATH` / `TLS_KEY_PATH` (optional overrides; if unset, falls back to locating `localhost+2*.pem` relative to cwd, tried at both `src-rust/` and the `webrtc/` root — fails loud via `process::exit(1)` if nothing resolves). For object storage: `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`/`AWS_REGION` are the default path; the shared client builder in `components/services/storage.rs` also accepts optional `STORAGE_ENDPOINT_URL`/`STORAGE_REGION`/`STORAGE_ACCESS_KEY_ID`/`STORAGE_SECRET_ACCESS_KEY`/`STORAGE_MEDIA_BUCKET`/`STORAGE_DOCUMENT_BUCKET` overrides to point uploads at a GCS-interop or DigitalOcean Spaces bucket (or custom bucket names) instead, with no code changes. Sensitive documents (pro-bono proof, screening evidence, payment proof, lawyer ID/affidavit verification) always go through this S3-compatible storage layer — the user-facing Blossom/S3 toggle (`Servers.tsx`) only controls profile picture/banner storage, never these. For the chat-attachment lifecycle sweeper (`services/attachment_lifecycle.rs`, AD-101 Phase 6): `ATTACHMENT_LIFECYCLE_POLL_MS` (default 3,600,000 — one hour), `ATTACHMENT_WITHDRAWAL_AFTER_SECS` (default 604,800 — 7 days unaccessed), `ATTACHMENT_ERASURE_AFTER_SECS` (default ~15,724,800 — 182 days withdrawn). All three are env-tunable specifically so a full withdraw → restore → erase cycle can be exercised in one sitting during testing (set them to a few seconds/minutes locally) — never lower them in a deployed environment's config, since the defaults are the real intended durations.

### Admin dashboard and tab permissions (frontend)

`SuperAdminMain.tsx` is a shared shell for Super Admin and Paralegal roles. On mount, it fetches `GET /api/tab_permissions/me` (via the shared `useTabPermissionState` Zustand store, `src/components/States/TabPermissionStates.tsx`) to determine which tabs the caller can use — this is a data-driven approach that lets Super Admin reconfigure access without code changes via a permissions matrix (`/superadmin/permissions` UI, `TabPermissionsEditor.tsx`).

**`persona_tab_permissions` is a real backend authorization source, not merely sidebar visibility.** The Rust guards for `/api/host/lawyers`, `/db_api/admin/all_unavailable_slots`, and `/api/audit_logs` all consult it directly (`authentication::tab_guard::tab_decision`) — the first two as `from_fn` middleware (`require_tab_lawyers` / `require_tab_schedule`), `/api/audit_logs` inline in the handler via `require_tab_access(&req, TAB_LOGS)`, backed by an in-memory `TabAccessCache` (`services/tab_access_cache.rs`) so the check doesn't hit the DB per request. This means checking or unchecking a box in the editor genuinely grants or revokes backend access — a denied tab renders an in-shell "Tab not available" panel (never a bounce to `/superadmin/login`; that was a bug, since fixed). (The ticket board's endpoints used to be tab-gated here too; they were removed along with the board itself — issue #272 / AD-100.)

The matrix can only **restrict**, never grant outside a hard, code-defined eligibility ceiling — `TAB_ELIGIBILITY` in `structs/tab_permissions.rs` (Rust) and `TAB_ELIGIBILITY` in `tabCatalog.tsx` (frontend, kept in sync by `src/__tests__/hostdashboard/tabEligibility.parity.test.ts`). Tabs are code-defined (a fixed universe of `tab_key` strings: `lawyers`, `schedule`, `accounts`, `logs`, `tab_permissions`, `badge`, `github_config` — `tickets` and `techadmin_calendar` went with the ticket board, and `certifications` with the firm-wide screening queue), each eligible for `super_admin` plus `paralegal` (with the exception below). `accounts` and `tab_permissions` are **Super-Admin-only** in the ceiling — both are privilege delegation (invite creation; editing this very matrix) — so `TabPermissionsEditor.tsx` excludes them from its grid entirely rather than showing permanently-dead checkboxes; every other tab is Host-configurable per role. `super_admin` itself is unconditionally granted for every tab it's eligible for (anti-lockout, enforced in code, in the PUT's validation, and by a DB `CHECK` constraint — see migration 021), so its editor column renders as a fixed "Always" label, not a checkbox.

`POST /api/tickets` (universal ticket filing) is deliberately **not** gated by this matrix — `client` and `lawyer` aren't in it at all, and the globally-mounted `EscalationWidget` posts there for every logged-in role.

The frontend's `TAB_ORDER`/`TAB_META` (in `tabCatalog.tsx`) is the single place tab metadata lives; `SuperAdminMain.tsx` maps each `tab_key` to an existing pane component (`PendingLawyersList`, `LawyerScheduleOverview`, `ServerLogsPage`, etc.) via a separate `TAB_RENDERERS` map, so there's no one-to-one coupling between tabs and components. The lawyer detail route (`/host/lawyers/:npub`) renders *through* the shell rather than bare, so `SuperAdminMain` resolves it to the `lawyers` tab and shows its own in-shell denial panel; the route itself only carries a `ProtectedRoute` seeded from `TAB_ELIGIBILITY.lawyers`. `Routes/TabGuard.tsx` still exists for this purpose but is currently imported only by its own test — the `/superadmin/screenings/:id` route it used to wrap is gone. (Comments in `TabPermissionStates.tsx` / `TabPermissionTypes.tsx` still describe it as the live non-shell gate.)

### Styling & CSS

- React Bootstrap 5 for UI components (avoid custom CSS where possible)
- Global styles in `src/index.css`
- Per-component CSS in `src/components/css/`
- Icons: Font Awesome (solid), React Icons

### Error handling and escalation widget

- **Global error boundary**: `ErrorBoundary` component + `window.onerror`/`unhandledrejection` listeners at app root buffer recent console errors (~10 most recent, in-memory ring buffer).
- **Escalation widget** (`EscalationWidget.tsx`): A floating "Report an Issue" button, mounted once at the root layout, available to all authenticated roles (client, lawyer, paralegal, super_admin). Opens a form to file a ticket with auto-collected diagnostic context (userAgent, route, appVersion, timestamp, recent errors). This replaced the lawyer-only `BugReportPage.tsx` and super_admin-only `DebugCreateTicket.tsx`, both of which have since been deleted — the widget is the only user-facing escalation path.

### Testing

- **Frontend unit tests**: Jest + React Testing Library, run with `npm test`
- **Integration tests**: Postman/Newman in Docker Compose (tests API endpoints, DB, auth flow). See `webrtc/postman/README.md` for the testing standards (naming convention, JWT-forging pattern, fixture requirements, CI wiring) — required reading before adding tests for a new handler.
- **Test data**: Loaded from `db/dump.sql` on container startup

### Important Caveats

1. **No Rust backend in test mode**: When running Jest locally, the backend is not running. Mock API responses in tests or run Docker Compose (`docker compose --env-file .env.test up`) for end-to-end validation.

2. **Yjs conflicts**: If the Yjs server crashes or WebSocket drops, reconnection is automatic but there's a brief sync window. If editing occurs during downtime, Yjs' CRDT algorithm resolves conflicts deterministically (operations are position-based, not time-based). Test concurrent edits with multiple clients to verify behavior.

3. **Private keys never leave client**: The Nostr authentication flow keeps private keys in-browser. Never send them to the server. Users sign challenges locally.

4. **Token rotation on refresh**: Refresh tokens are invalidated after use. Old refresh tokens cannot be reused (prevents replay attacks). Tokens are validated with HMAC SHA256 in the Rust backend.

5. **sqlx offline mode**: The Rust backend uses `SQLX_OFFLINE=true` in Docker for compile-time query validation. If you add/change database queries in `src-rust`, run `cargo sqlx prepare` locally to regenerate `.sqlx/` before building Docker images. Without this, the compile-time checks will fail.

6. **Relay consistency for Nostr**: Published profile updates only sync if the publishing relay is in the reading relay list. Check that relay URLs match exactly (trailing slashes, subdomains). This is a common source of "profile updated but didn't persist" bugs.

7. **WebRTC NAT traversal**: ICE configuration starts from `PEER_CONFIG.config.iceServers` in **`src/config/api.ts`** (from `VITE_STUN_URLS`) — *not* `src/config/Peer.js`, which is dead code that never held it. At runtime `src/components/Utils/iceServers.ts` **appends** a self-hosted `coturn` TURN relay to that list, fetching short-lived per-user credentials from `GET /api/turn_credentials` before the first `createPeer()`. The room used to be deliberately STUN-only; that changed once a cellular participant was proved unreachable in a field test (see [WebRTC Video](#webrtc-video) below, and `webrtc/docs/networking/gcp-video-field-test-guide.md` part 7). **TURN is appended, never substituted** — the STUN entries stay first, so a direct path is always preferred and the relay is a genuine last resort. With the relay env unset (local dev, CI) the backend answers 200 with an empty `uris` list and the room is STUN-only, which is the normal state there and not an error.
   Connections therefore land in one of three tiers — `host`/`host` (same LAN), `srflx`/`srflx` (via STUN), or `relay` (through coturn). `src/components/Video/sessionDiagnostics.ts` records which tier each pair reached and what candidates it gathered, and `classifyVerdict()` turns that inventory into one of twelve named diagnoses: the healthy `connected-lan` / `connected-stun` / `connected-relay`, the works-but-suboptimal `connected-hairpinned` (same NAT on both sides yet routed out and back), the not-yet `connecting`, the honest `unknown`, and six real failures — `mdns-blocked`, `no-stun-reflexive`, `symmetric-nat-or-hairpin`, `no-remote-candidates`, `relay-never-allocated`, and `relay-allocated-still-failed`.
   Three of those carry non-obvious meaning. `no-remote-candidates` means the far side's candidates never arrived at all, i.e. a **signaling** failure rather than an ICE one; the two are constantly confused and need opposite fixes. `relay-never-allocated` means TURN *was* offered and the allocation failed — a server-side fault (firewall, shared secret, coturn itself), not either participant's network. `relay-allocated-still-failed` means the relay did its job and the pair still never bound, which rules TURN provisioning out. Note `symmetric-nat-or-hairpin` is now only reachable when **no relay was offered at all**, so seeing it in a deployment that has one points at missing `TURN_*` env rather than at the network.
   `classifyVerdict()` takes an optional tri-state `turnProvisioned`; `undefined` means *unknown* and never yields a relay-provisioning verdict, which is what keeps exports recorded before TURN existed classifying exactly as they always did. A floating on-screen panel (`VideoDiagPanel.tsx`) shows all of this live to every participant with no setup, including whether the relay was available; `__videoDiag()` prints it and `__videoDiagSave()` exports it. Collect the export from **every** participant — one side alone cannot tell "they sent nothing" from "we rejected theirs", which is exactly the limitation of chrome://webrtc-internals.

Two related behaviors exist because of that signaling-vs-ICE distinction. First, PeerJS gives each client **one** WebSocket carrying every mesh peer's handshake, so *everything* that initiates signaling — outgoing dials, the reconciliation sweep's re-dials, and inbound `call.answer()` alike — is routed through a single shared pacer (`src/components/Utils/signalPacer.ts`, spacing `DIAL_STAGGER_MS`). One clock, not one per path: on a lossy link TCP head-of-line blocking on that socket stalls *all* queued handshakes together, and two independently-spaced batches can still collide because neither knows about the other. The answer side matters most — glare means a joiner is *dialed by* roughly half the room, so it is the larger half of the burst. `waitForLocalStream`'s retry and the sweep's backoff both carry jitter for the same reason: a flat interval phase-locks everything that is waiting.

Second, two different `5`s that are easy to confuse. `STUCK_PEER_ATTEMPT_THRESHOLD` (5 sweep re-dials to **one peer**, ~30s) only changes that peer's tile to "Still trying to connect…" — the retry itself stays deliberately uncapped. `MAX_PEER_REBUILDS` (5 rebuilds of the **whole `Peer` object**, ~31s across 1s/2s/4s/8s/16s) is terminal: exhausting it surfaces "reconnecting failed 5 times" with a Retry button.

8. **CI has five jobs, plus CD**: `.github/workflows/ci.yaml` triggers on push/PR to `main`.
   - **PR runs skip what the PR can't affect.** A first job, `changes`, diffs GitHub's test merge against its first parent (main) and gates the rest: website files (`webrtc/src/`, `mls-wasm/`, npm/Vite/TS/ESLint/Jest config, `Dockerfile.frontend`, Caddy) run only `frontend`; backend files (`src-rust/`, both `db/` trees, `postman/`, `Dockerfile.backend`, `docker-compose.yaml`, `webrtc/scripts/`) run `build-backend`, `integration-tests`, `migrations` and `code-quality`; `.md` files and docs folders run none of them. It never skips on a guess: anything unrecognised (`ci.yaml` itself included) runs everything; a side still runs if any of its files names a changed file by path or quoted file name (that is how `tabEligibility.parity.test.ts` and `AffidavitStatus.test.tsx`, which read Rust files, keep running when only those Rust files change); any `.ts`/`.tsx` runs `frontend` (`eslint .` lints them all); jobs skip only on an explicit `'false'`; any error runs everything. **Pushes to `main` always run all five**, because deploy and Deploy production need all four images for every commit. When adding a new top-level area, add its prefix to `WEBSITE` or `BACKEND` in that job, or it keeps running everything. Replayed on the 60 PRs before it landed: 50 ran everything (they touched both sides or `ci.yaml`), 5 frontend only, 3 backend only, 2 nothing heavy.
   - `build-backend` builds the backend Docker image once, tagged per run (`BACKEND_IMAGE`), and loads it into the runner PC's shared Docker daemon, where every integration leg uses it directly. There is no artifact hand-off: all jobs run on the self-hosted runners on one PC (main-org, `runs-on: [self-hosted, autodrafter]`); adding runners on a second machine would need the hand-off back.
   - `integration-tests` synthesizes `webrtc/.env` from GitHub secrets and runs one matrix leg per `postman/collections/*.json` domain file (`docker compose up --abort-on-container-exit --exit-code-from newman`, each leg with its own throwaway DB+backend, running in parallel). Keep the matrix list in `ci.yaml` in sync with the files on disk — a dangling entry is a permanently red leg, and a missing one means a collection nothing ever runs.
   - `migrations` runs `webrtc/scripts/check-migrations.sh` against the PR's base (or, on a push to `main`, what `main` was before it): merged migrations unchanged, no `BEGIN`/`COMMIT`/`CONCURRENTLY` in new ones, each new one applied strictly and re-runnable on top of the base's `dump.sql`, and the result structurally equal to the branch's `dump.sql`. One throwaway `postgres:16`, nothing compiled.
   - `code-quality` runs `cargo fmt --check`, `cargo clippy`, and `cargo test`. It **does** boot a `postgres:16` service and load `db/dump.sql`, because `cargo sqlx prepare` needs real tables — it is not the DB-free static-analysis job older comments describe. It no longer replays `db/migrations/` on top (that replay used `|| true` and hid every SQL error); the `migrations` job guarantees `dump.sql` already matches. **Only `cargo test` is a hard gate**; fmt and clippy are `continue-on-error`.
   - `frontend` runs the exact `npm run build` the deploy runs (mls-wasm + `tsc -b` + Vite, after `npm ci` against `package-lock.json`), then the MLS wasm verify scripts (`verify:mls*`; these were a separate `mls-wasm` job until it was folded in to stop compiling the crate twice at once), then `npm run lint` (errors fail, warnings don't) and Jest (`--maxWorkers=2`, because the runner PC is busy with the other jobs and heavy UI suites like `lawyers.near-you` can time out on a saturated machine). Added after MUI 9's removed system props (`display=`, `alignItems=` on `Typography`/`Stack`) merged cleanly and only broke at the deploy's web build.
   - **The runner PC crashes under peak load** (random rustc/npm SIGSEGV, a buildx `crc32 mismatch`), worst on merge-to-main runs. That is hardware (non-ECC RAM or heat), not code: "Re-run failed jobs" is the fix for a one-off. To keep load down, the workflow sets `CARGO_BUILD_JOBS=3` and `RUST_MIN_STACK` for every job, and the Docker image builders (build-backend, deploy) get 8 of the 16 threads via buildx `driver-opts: cpuset-cpus=0-7`. MoreInLaw - Offline's Forgejo runners share the PC (capped at 12 threads / 32 GB in their own config). Don't add a second job that compiles mls-wasm or the backend in parallel with the existing ones.
   - **`deploy` (CD) runs only when a pull request is merged into `main`, after the five jobs above pass.** GitHub starts the workflow the same way for a merge and for a commit pushed straight to `main` (or edited on GitHub's website), so a small job beside it, `merged-pr`, asks GitHub's API which pull request produced the pushed commit. A direct push still runs every check, but `merged-pr` fails and deploy doesn't run; the change ships with the next merged PR instead. It fails rather than skipping so a green push run on `main` still means "deployed", which `release.yaml` relies on. A branch rule requiring PRs would stop such pushes outright, but needs GitHub Pro on this private repo. Deploy signs in to GCP as the `cd-deployer` service account via Workload Identity Federation (no stored key; Google trusts only jobs on this repo's `main` branch; settings are built-in defaults in the job's `env:`, each overridable by a repository variable of the same name — `GCP_WIF_PROVIDER`, `GCP_DEPLOY_SA`, `VM_NAME`, `VM_ZONE`, `AR_HOST`; no GitHub environment, since environments on private repos need a paid plan; none of them is a secret), pushes backend/web/yjs/peerjs tagged with the commit SHA to Artifact Registry (`asia-southeast1`; the web image carries no domain, since its URLs are paths like `/backend` resolved against the page, so the same images can go to production), then over an IAP tunnel runs `webrtc/scripts/deploy-roll.sh` on the test VM from `/opt/autodrafter`: `pg_dump` backup, `deploy-migrate.sh` (applies `db/migrations/*.sql` not yet in the VM's `deploy_migrations` table, keyed by filename, each in one transaction), `up -d` of the five services (backend, paywall, web, yjs, peerjs), health check, and automatic rollback to the previous tag. `.github/workflows/rollback.yaml` restores an earlier SHA by hand. **Production** has its own manual workflow, `.github/workflows/deploy-production.yaml` (Actions → Deploy production): it takes the SHA of a commit already on `main`, checks that commit's four images exist in Artifact Registry (i.e. the test server already ran them), and rolls the production VM (`vars.PROD_VM_NAME`/`PROD_VM_ZONE`, default `moreinlaw-prod` / `asia-southeast1-b`) to those exact images with the same `deploy-roll.sh`; nothing is rebuilt, and an older SHA is production's rollback. Both deploy workflows build their file bundle with `webrtc/scripts/make-deploy-bundle.sh`. Each deploy also carries a release label from `git describe` (`v0.9.0`, or `v0.9.0-3-gabc1234` after it), baked into the page as `VITE_APP_VERSION` (bug reports, video diagnostics) and served by the backend at the public `GET /api/version`. **Releases** are cut with `.github/workflows/release.yaml` (Actions → Release): SemVer, following MoreInLaw - Offline's convention (tag `v0.9.0`, title "MIL - Online 0.9.0 (alpha)"); it only releases a commit with a green CI run on `main`, adds the version as a tag to that commit's existing images (no rebuild), and creates the GitHub Release with generated notes. `-rc.N`-style versions are pre-releases; others become "latest". `docker-compose.deploy.yaml` pins `name: dev6` because the live database volume is `dev6_db_data`; don't remove it. New migrations must be additive and must not contain their own `BEGIN`/`COMMIT` or `CONCURRENTLY`.
   The `frontend` job gates the build, lint and Jest on every PR. Running `npm run build` locally before pushing still saves a round-trip.

9. **Migration + sqlx coordination**: When adding new migrations or changing existing `sqlx::query!`/`query_as!` macros, migrations must be applied to the database BEFORE running `cargo sqlx prepare`. The sequence is: (1) write migration files under `db/migrations/`, (2) apply them to your local dev DB, (3) write/change Rust code using `sqlx::query!`, (4) run `cargo sqlx prepare` to regenerate `.sqlx/`. If you try to prepare before applying migrations, the compile-time checks will fail because the tables/columns don't exist yet. This matters because `SQLX_OFFLINE=true` is used in Docker builds — `.sqlx/` is the source of truth for type-checking during CI builds.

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
- **WebRTC setup**: `src/components/Video/` (mesh, diagnostics), `src/config/api.ts` (`PEER_CONFIG`, ICE servers)
- **Rust routes & middleware**: `webrtc/src-rust/src/main.rs`
- **Database schema**: `webrtc/db/dump.sql`
- **Postman tests**: `webrtc/postman/collections/*.json` (split by route domain; CI runs each file as a parallel matrix leg)

## Useful Resources Within This Repo

- `README.md` (root, landing page) and `webrtc/README.md` (the full guide): setup, architecture diagram, security design, testing methods
- `webrtc/docs/`: Implementation guides (e.g., camera/mic cleanup, testing strategies)
- `.github/workflows/`: CI/CD pipelines (test, build, deploy)

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).


## Comment budget

**Comment the why. Never the what.** The code already says what it does.

- Keep comments few, and never compare new code with what it replaced.
- No comment that restates the line below it.
- No section-banner comments (`// ---- Helpers ----`).
- No comment on an obvious parameter, field or import.
- A doc comment on a public item earns its place; on a private one-liner it
  usually does not.
- An inline comment must name a **decision, a constraint, or a trap**: why this
  and not the obvious alternative, what breaks if it changes, what was measured.
- Prefer a better name over a comment explaining a bad one.

The test: delete the comment. If nothing is lost, it should not have been there.
If a reader would reintroduce the bug it warns about, keep it.

This budget governs **new and edited code**. Do not strip existing comments in
passing — many of them record a real incident, and that is exactly the kind
worth keeping.

**One exception: summaries for the source search.** Crash-fix and suggestions
retrieve code by matching a user's report against the code's comments
(`rag_source`), and a report finds only code whose comments share its words.
Crash-fix searches this crate; suggestions search it and the frontend
(`mil-offline/src`, labelled `ui/`).

- **Backend, for suggestions and crash-fix.** Every `.rs` file opens with a
  `//!` paragraph: first what it does for the user and how it fails, then "This
  runs when the user …" and the symptoms they would report ("the message never
  arrives"). Every Tauri command and pub fn a user action lands in gets a `///`
  written the same way. A crash report is matched on its panic message and what
  the user says, so name the failure the user sees, not only the cause.
- **Frontend, for suggestions only.** Every `.ts`/`.tsx` file opens with a `//`
  paragraph written the same way, and the exported component, hook or service
  function a user action lands in gets a `//`.
- The function comment carries the most: the file summary reaches only the word
  search. Write the words the English rewrite of a report would use.
- Change what the user does or sees, update its summary in the same change.
- Quote on-screen text only after finding it in the code; claim only what the
  code does. Never quote an example request or test sentence, and never a file
  path. File and function tops only.
- Measure before and after, and revert what drops: `the_right_file_reaches`,
  then the ignored `replay_phone_rewrites` and `replay_bank_cases`. Reasons and
  figures: "Writing summaries for the search" in `docs/SOURCE_RAG.md`.

  ## Keeping Claude Code cheap here

Full guidance: https://code.claude.com/docs/en/costs. What matters in *this*
repo, because these are the traps this codebase actually sets:

- **Never run `adb logcat` unfiltered**; it floods context in seconds. Pipe it:
  `adb logcat | grep -E "mls:|relays:|call:"`. Cover failure as well as
  success, or silence reads as "fine" when it means "the filter missed it".
- **Grep a build log, never read it, but do not trust the grep either.** The
  output is enormous, so filter for `BUILD SUCCESSFUL|BUILD FAILED|Finished .*
  APK`. Then check the artifact's timestamp against the build start before
  signing or installing anything: a failed build leaves the previous artifact
  in place, exits 0 through the npm wrapper, and an install of it reports
  success. That is how a stale APK reached a device twice in one day. After
  installing, compare the on-device hash with the built one.
- **Check with `npx tsc --noEmit` and `cargo test --lib`, not a rebuild.** Both
  are seconds. An Android build is 15 to 25 minutes and tells you no more about
  correctness. Rebuild to *install*, not to verify.
- **Read the part of a file you need.** Several run past 1,000 lines. Grep for
  the symbol, then read around it, including the comment above it: this
  codebase explains its constraints there.
- **Do not re-read a file to confirm an edit landed.** `Edit` fails loudly if
  it did not.
- **`/clear` between unrelated features.** Drafting, chat, calls and screening
  share almost no context. Carrying one into the next pays for it on every
  later message.
- **Sonnet for ordinary work, Opus for architecture.** Match the model to the
  task with `/model`.
- **Plan before anything that ends in a build.** A wrong approach here is not a
  wasted edit, it is a wasted 20 minute rebuild and reinstall. Plan mode costs
  one exchange and has already saved several: the in-call chat was built on the
  wrong transport once and had to be reverted and rebuilt.
- **Send verbose output to a subagent.** Log analysis, chunk dumps and long
  test runs belong in a subagent whose context is thrown away, with only the
  answer coming back.
- **Prefer the CLI to an MCP server.** `gh` and `adb` are already here and cost
  nothing in context; an MCP server adds tool definitions to every request.

  ## Compact instructions

When compacting, keep what is expensive to rediscover and drop what is cheap to
re-read.

**Keep**: what was verified on a device versus only type-checked; which build
hash is installed on which device; decisions and the reason behind them,
especially reverted approaches and why they failed; and any outstanding
question waiting on a person.

**Drop**: build and test log output, file contents that can be re-read, and
the step-by-step of how a file was edited.

## Work Rules

> **These rules are mandatory. Treat them as hard constraints, not suggestions.**
> If a rule requires stopping, stop. Do not continue by making an assumption, silently changing the rule, or working around it.
> If two rules conflict, stop and ask me which rule takes priority.

### How to Stop

When a rule says **stop**:

1. Start your message with **STOP:**, then name the rule that triggered it.
2. Say exactly what you need from me (a mode switch, a model switch, an approval, an answer).
3. Wait. Do not continue, do partial work, or "get a head start" until I answer.

### Stop Points (Quick Reference)

Stop and wait for me when any of these happen:

- A new task starts, or I ask you to plan, and we are **not in plan mode**.
- The active model is wrong for the current phase (Opus 5.5 for planning, Sonnet 5.5 for implementation).
- You are about to edit files or write code and **the plan has not been approved**.
- The approved plan needs to change partway through implementation.
- My request is ambiguous, or I reference something you can't see.
- A separate task comes up mid-session.
- You want to add a dependency or touch anything outside the approved plan.
- The formatter would reformat files outside the task.
- You can't write a test first for a change.
- You want to spawn a subagent.
- A validation check fails and you can't fix it within the task's scope, or a check can't be run at all.
- The session reaches about 100–150K tokens (write the handoff).
- It's about 4:10–4:20 PM (give the daily update).
- I say I'm close to my usage limit (finish the current small step, then write the handoff).
- Two rules conflict.

### Usage and Session Limits

- **Usage check-ins:** You cannot see my weekly usage or remaining budget, so never estimate or guess it. Instead, remind me in one line to check my usage at natural checkpoints:
  - At the start of a session.
  - After a major milestone (plan approved, tests passing, task done).
  - Before anything expensive (spawning subagents, large refactors, long test or build runs).
- If I say I'm close to my limit, finish the current small step, then write the handoff (see **Session limit**). Do not start new work.
- **One task per session:** Each session is for one task only. Long, mixed sessions fill the context with unrelated detail, which leads to worse reasoning and avoidable mistakes.
- **New work mid-session:** If a separate task comes up, whether I bring it up or you notice it (an unrelated bug, a refactor, a follow-up feature), **do not start it.** Stop and ask:
  > "This looks like a separate task: <one-line description>. Handle it here, or start a new session for it?"
  - Recommend a new session by default. Suggest handling it here only if it's tiny **and** it blocks the current task.
  - If I choose a new session, give me a short starter prompt for it (goal, relevant files, key context) so it starts clean.
  - If I say to handle it here, do it, then go back to the original task.
- **Session limit:** At approximately 100–150K tokens, stop and create a concise handoff for the next session.
- **Handoff format:** Every handoff uses this template, kept short:
  - **Goal:** what the task is, in one line.
  - **Done:** what's finished and validated.
  - **Left:** what's still to do, in order.
  - **Files:** the files touched or relevant.
  - **Next step:** the exact first thing the next session should do.
- **End-of-day cutoff:** If the task is not marked done by approximately **4:10–4:20 PM**, stop work for the day and continue tomorrow. Do not rush, extend the session, or declare the task complete solely to meet the cutoff.

### Planning and Execution

- **Plan mode required:** Every new task starts in plan mode. If a new task starts or I ask you to plan, and we are not in plan mode, **stop** and ask me to switch to plan mode. Do not start planning until I do.
- **Tiny-change exception:** For a tiny change (a typo or a one-line fix), you may skip plan mode. Instead, **stop**, say in one line what you will change, and wait for my OK.
- If I provide a plan, review it in plan mode and follow it unless a blocker or ambiguity requires clarification.
- If I do not provide a plan, create one in plan mode.
- **Options and tradeoffs:** If there is more than one reasonable approach, list 2–3 options with their pros and cons, then recommend one and say why. If there is only one sensible approach, say so in one line. Don't invent alternatives.
- **Risks:** Every plan ends with a short "Risks" line: what could break, or what you're unsure about.
- **No code before approval:** Do not edit files or write code until I approve the plan.
- **No silent plan changes:** If the plan needs to change during implementation (a step turns out wrong, or a new step is needed), **stop**, explain the change, and wait for my approval.
- Keep the plan proportional to the task. Do not spend excessive effort planning trivial changes.
- **Stay in scope:** Do not add unrelated improvements, refactors, cleanup, dependencies, or features unless they are necessary for the requested task or I explicitly approve them. If something out of scope comes up, follow **New work mid-session**.

### Model Usage

- **Planning and reasoning:** Use **Opus 5.5** for planning, investigation, and complex reasoning.
- **Implementation:** Use **Sonnet 5.5** for implementation.
- **Hard rule:** If the active model is not Opus 5.5 when planning, investigating, or doing complex reasoning, **stop immediately** and ask me to switch to Opus 5.5.
- **Hard rule:** If the active model is Opus 5.5 when implementation begins, **stop immediately** and ask me to switch to Sonnet 5.5 before continuing.
- **Switch once per task:** Switch from Opus 5.5 to Sonnet 5.5 once, right after I approve the plan. Each switch makes the new model re-read the whole conversation at full cost, so avoid switching back and forth.
- **Debugging during implementation stays on Sonnet 5.5.** Reading files, tracing a bug, or fixing a failing test is part of implementation. Ask me to switch back to Opus 5.5 only if the approved plan itself needs to change.
- Keep planning/reasoning and implementation roles strictly separate unless I explicitly approve a deviation.
- Do not switch models silently.
- If a required model is unavailable, stop and tell me. Do not silently substitute another model.

### Clarification and Missing Context

- **Clarify ambiguity:** If my request is not specific enough to confidently determine the intended behavior or implementation, stop and ask me to clarify before proceeding.
- Do not make assumptions when clarification could materially affect the implementation.
- **Ambiguity threshold:** Stop for ambiguity only when different reasonable readings of my request would lead to different code or behavior. Do not stop for minor wording questions that wouldn't change the result.
- **External references:** If I reference something outside the Claude/repository context and the required information is unavailable, ask me for the relevant file, link, screenshot, or other reference.
- Never guess, fabricate, or invent missing context.

### Test-Driven Development

- **Test first:** Write or update the relevant test before writing the corresponding implementation.
- When practical, establish a failing test that demonstrates the missing behavior before implementing it.
- Do not write implementation code first and retrofit tests afterward.
- If a change genuinely has no meaningful automated test—for example, certain documentation or configuration-only changes—**stop**, explain why, propose the validation you'll use instead, and wait for my approval.

### Validation

Before considering a task complete, run all applicable validation checks:

- Tests
- Formatters
- Linters
- Type checkers
- Build checks

- **Formatting:** Use the formatter the project already uses, and run it in check mode to confirm. Examples:
  - Rust: `cargo fmt` (check with `cargo fmt --check`)
  - JavaScript/TypeScript: Prettier (check with `prettier --check`)
  - Python: `ruff format` or Black (check with `--check`)
  - Go: `gofmt` (check with `gofmt -l`)
- Format only the files you changed. If the formatter would also reformat files outside the task, **stop** and ask me first.
- If the project has no formatter set up, do not add one without my approval.

- **No known failures:** Do not consider a task complete while applicable tests, formatters, linters, type checkers, or build checks are failing.
- If a check fails and fixing it would go outside the task's scope, **stop** and ask me how to proceed.
- If a check cannot be run, **stop**, tell me which check and why, and wait for my decision.
- Do not hide, ignore, suppress, or work around a failing validation check merely to declare the task complete.

### Frontend Verification

When working on frontend tasks:

- If the work involves a web application, ask whether I want browser-based visual verification when browser verification is available and would meaningfully validate the change.
- If the work involves mobile development, ask me for a screenshot or other rendered-output evidence when visual verification is needed.
- Do not assume that code correctness means the rendered UI is correct.
- When visual verification is requested, verify the actual rendered result rather than relying solely on source code inspection.

### Subagents

- **Explicit consent required:** Never spawn a subagent without my explicit approval.
- Before requesting approval to spawn a subagent, briefly explain:
  - Why the subagent is needed.
  - The specific task it will perform.
  - Why that work cannot be efficiently completed directly.
- **Concurrency limit:** Use no more than 2 concurrent subagents unless I explicitly approve more.
- **Simple tasks:** Use 0 subagents for simple implementation, bug fixes, or single-file changes.
- **Focused investigation:** Use 1 subagent when focused research, investigation, or independent review provides clear value.
- **Parallel work:** Use 2 subagents only when the task genuinely benefits from parallel work and I explicitly approve both.
- Do not duplicate work across subagents.
- Keep every subagent scoped to the current task.
- Do not use subagents for unrelated exploration or speculative work.
- Review and validate all subagent output before incorporating it into the work.

### Completion and Reporting

- Do not declare the task complete until the requested work is implemented and applicable validation has passed.
- At the end of each working day, provide only:
  - **Completed**
  - **In Progress**
  - **Blockers**
  - **Next Step**
- Write the daily update in super plain English. Keep it short, skip the jargon, and make it understandable to someone who doesn't read code.
- **Friday demo:** Every Friday, produce a simple, demo-ready summary in super plain English showing what was actually completed that week. Keep it focused so we don't waste everyone's time.
- The demo must reflect completed, validated work rather than planned or partially implemented work.
- On Fridays, the demo replaces the daily update. Do not produce both.

### Definition of Done

A task is done only when:

- The requested behavior is implemented.
- The implementation stays within the requested scope.
- Relevant tests exist and pass.
- Changed code is formatted with the project's formatter, and its check mode passes.
- Linters pass.
- Type checkers pass.
- Applicable build checks pass.
- Frontend changes have been visually verified when appropriate.
- No known validation failures remain.
- Any limitations or checks that could not be performed are explicitly documented.
- The final response accurately describes what was actually completed.

### Priority

1. Follow explicit user instructions.
2. Follow the model-usage rules.
3. Respect session limits and prompt me to check usage.
4. Stay focused on the requested task.
5. Prefer the smallest correct change over unnecessary complexity.
6. Validate before declaring completion.
7. When a required condition cannot be satisfied, **stop rather than guessing or silently bypassing the rule.**

## Pull requests on gitworkshop

This repository is on gitworkshop; its base branch is `main`. A branch named
`pr/<name>` opens a pull request and any other name pushes straight to the team
repository, public for good. Work on your own branch first (`<owner>-<feature>`),
push it, then bring `pr/<owner>-<feature>` up to it and push that. Never start the
work on the `pr/` branch. `webrtc/scripts/gitworkshop/pr.sh start <feature>` makes
both branches and `pr.sh push` runs `check.sh`, then does the pushes; never a raw
`git push`, `git push --all` or `ngit send`. Set your name once with
`git config pr.owner <your-name>`. Install the push guard first (MIGRATION_GUIDE.md, step 5).

# DON'T COMMIT THIS

## Commit and PR

Please no AI Trailer.