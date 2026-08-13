<a id="readme-top"></a>

# MIL - Online

**Auto Drafter** is an advanced document automation and collaboration platform for law firms and legal professionals. This repository contains the **frontend** and **real-time collaboration** layer: video conferencing, real-time document editing, chat, lawyer booking, and admin tools. It works with a Rust backend (in this repo) for API and database.

---

## 📑 Table of Contents

1. [📘 About The Project](#about-the-project)
    * [💡 Description](#description)
    * [🛠️ Tech Stack](#tech-stack)
2. [💳 Paywall Service — Lightning & On-Chain Payments](#paywall-service)
3. [🔮 Why Nostr?](#why-nostr)
4. [👥 Roles & Admin Personas](#roles-personas)
5. [💬 MLS/Marmot Encrypted Chat](#mls-chat)
6. [🏅 Account Badges](#account-badges)
7. [🗂️ Tab-Based Authorization](#tab-authorization)
8. [📅 Admin Calendar & Task Assignment](#admin-calendar)
9. [🎫 Support Tickets & Audit Logging](#tickets-audit)
10. [🤖 AI Screening (On-Device)](#ai-screening)
11. [🔒 Security Design](#security-design)
    * [🔑 Authentication](#authentication)
    * [🪪 Authorization](#authorization)
    * [🔁 Token Lifecycle & Rotation](#token-lifecycle-rotation)
    * [🗄️ Refresh Token Storage Strategy](#refresh-token-storage)
    * [🛡️ Security Principles Applied](#security-principles)
12. [⚙️ Setup](#setup)
    * [✅ Prerequisites](#prerequisites)
    * [🚀 Installation](#installation)
13. [🧪 Tests](#tests)
    * [🔎 Overview](#tests-overview)
    * [🧪 Testing Prerequisites](#tests-prerequisites)
    * [👮 Postman](#postman-setup)
    * [🐳 Local Integration Testing (Docker Compose)](#local-integration-testing)
    * [🧪 Simulating CI with Act](#simulating-ci-with-act)
    * [🗄 Database Updates & SQLx Cache](#database-updates-sqlx-cache)
    * [📋 Testing Methods Summary](#testing-methods-summary)
14. [🗂️ File Tree](#file-tree)
15. [🧾 Version History](#version-history)

---

<a id="about-the-project"></a>
## 📘 About The Project 

<a id="description"></a>
### 💡 Description 

Auto Drafter streamlines legal workflows by combining:

- **Live video sessions** — WebRTC-based video calls per room
- **Real-time document editing** — Collaborative Quill editor synced with Yjs
- **Session management** — Join/leave rooms, name entry, role-based access
- **In-session chat** — Sidebar chat during video/document sessions (server-readable, AES-256-GCM at rest — for compliance/audit, not E2E)
- **1:1 client↔lawyer chat** — End-to-end encrypted via MLS/Marmot over Nostr relays (the backend never sees plaintext or ciphertext)
- **Lawyer discovery & booking** — Public lawyer list, calendar, and booking (Lightning + on-chain payments)
- **Multi-persona admin dashboard** — Super Admin and Paralegal share one dashboard shell, gated by a runtime tab-permissions matrix
- **Admin Calendar & task assignment** — Super Admin assigns tasks to Paralegals with status tracking; Paralegals also manage their own personal calendar events
- **Account lifecycle** — invite-only onboarding for staff roles, reversible deactivation, and hard deletion
- **Support ticketing & audit logs** — universal issue escalation routed to either the MIL - Online maintainers' repo or this deployment's own Host-configured repo, plus a structured audit trail for security/compliance events
- **Account badges** — server-issued platform badges for all vouched-for roles; lawyers additionally get a portable, Nostr-signed badge
- **AI-assisted screening** — on-device ONNX inference (no external AI API) for certificate-of-indigency and lawyer-affidavit review, advisory only — a human still approves/rejects
- **Nostr integration** — identity, lawyer profile storage, feed, and the MLS chat transport
- **Auth** — Nostr challenge-response login, JWT-based API authorization, protected routes

The app is built for legal practitioners who need to draft letters, affidavits, pleadings, and other documents while collaborating in real time over video and text.

---

<a id="tech-stack"></a>
### 🛠️ Tech Stack 

#### Frontend & build

| Category        | Technology |
|----------------|------------|
| **Framework**  | React 18 |
| **Language**   | TypeScript |
| **Build**      | Vite 8 |
| **Routing**    | React Router DOM 7 |
| **State**      | Zustand |

#### UI & styling

| Category        | Technology |
|----------------|------------|
| **Components** | React Bootstrap 2 (+ Bootstrap 5 CSS), Material UI (MUI) |
| **Icons**      | Font Awesome, React Icons, Lucide React |
| **Calendar**   | React Big Calendar, date-fns, Moment |
| **Alerts**     | Material UI (MUI) |

#### Real-time & collaboration

| Category        | Technology |
|----------------|------------|
| **Video / WebRTC** | Simple-Peer, PeerJS, `peer` (signaling) |
| **Collaborative editor** | Quill, Quill Delta, Quill Cursors, y-quill |
| **CRDT sync**  | Yjs, y-websocket, custom server (`yjs-server.cjs`) |
| **Export**     | quill-to-word |

#### Backend & API

The database is running in the server.

| Category        | Technology |
|----------------|------------|
| **Backend**    | Rust (see `src-rust/`, `Dockerfile.backend`) |
| **Database**   | PostgreSQL 16 (Running on Server) |
| **HTTP client**| Axios |
| **Auth**       | JWT (jwt-decode) |

#### Other

| Category        | Technology |
|----------------|------------|
| **Nostr**      | nostr-tools, @nostr-dev-kit/ndk, @noble/secp256k1 |
| **Face / liveness** | face-api.js, react-camera-pro |
| **Document export** | jspdf |
| **MUI styling** | @emotion/react, @emotion/styled |
| **Audio processing** | @sapphi-red/web-noise-suppressor |
| **Location** | ngeohash |
| **Utilities** | uuid, canvas-confetti |
| **WebSocket** | ws |
| **Testing**    | Newman (Postman) in Docker |
| **Lint**       | ESLint, TypeScript ESLint |

#### Encrypted chat & ML inference

| Category        | Technology |
|----------------|------------|
| **MLS chat engine** | `mls-wasm` (standalone Rust crate → WASM via `wasm-pack`), built on `mdk-core` (Marmot Development Kit, MIT) + OpenMLS |
| **Chat persistence** | IndexedDB snapshot export/restore (one engine per logged-in user) |
| **On-device ML** | ONNX Runtime, Gemma-4-E2B-IT (quantized), 3-session inference (vision encoder / embed tokens / decoder) |


---

<a id="paywall-service"></a>

## 💳 Paywall Service — Lightning & On-Chain Payments

MIL - Online includes a **standalone Rust microservice** (`webrtc/src-rust/paywall/`) for consultation fee payments via Bitcoin. It supports two payment methods:

### Lightning Network (Node-to-Node Forward)
1. **Client** requests a Lightning invoice for a lawyer consultation (amount = lawyer's fee + platform fee).
2. **Platform node** receives the payment via the invoice, then **forwards the lawyer's share** to their LNURL endpoint (lawyer's node/wallet).
3. **Retry loop** (`lightning_payment_forwarder`) ensures failed forwards are retried up to 5 times before manual intervention is required.

### On-Chain (Address Forward)
Similar pattern: create address, poll for payment, forward lawyer's share to their on-chain address with retries.

### Key Components
- **BTCPay Server integration** — Greenfield API for invoice creation, payment polling, and LNURL resolution.
- **Async retry loops** — background tasks that sweep for unpaid/unforwarded invoices every 60 seconds.
- **Claim-before-pay pattern** — atomic DB update ensures idempotency (no double-pays even if concurrent forwards race).

### Environment Variables (Paywall)
- `BTCPAY_URL` — BTCPay server base URL
- `BTCPAY_API_KEY` — Greenfield API token
- `BTCPAY_STORE_ID` — single platform store ID
- `PLATFORM_WALLET` — LNURL or Lightning Address the platform node forwards into
- `PLATFORM_FEE_PERCENTAGE` — service fee (e.g., `10` for 10%)

### Related Documentation
- **[PAYWALL_CONTEXT.md](webrtc/src-rust/paywall/PAYWALL_CONTEXT.md)** — detailed architecture, DB schema, test instructions
- **[PAYWALL_SETUP.md](PAYWALL_SETUP.md)** — BTCPay server setup and configuration
- **Port**: 8084 (via `VITE_PAYWALL_SERVER_URL`)

---

<a id="why-nostr"></a>

## 🔮 Why Nostr?

MIL - Online uses [Nostr](https://nostr.com) (Notes and Other Stuff Transmitted by Relays) for two distinct purposes: **identity** and **profile data storage**. These replace what traditional apps would handle with a username/password database and a profiles table.

### Identity — keypair authentication, no passwords

Every user (lawyer or client) has a Nostr keypair: a public key (`npub`) and a private key (`nsec`). The private key never leaves the user's device. Login works via challenge-response:

1. The server issues a unique challenge string.
2. The client signs it with their private key.
3. The server verifies the signature against the public key.

Signing proves ownership of the key without exposing it. There is no password to hash, store, or breach.

### Profile data — kind-0 events on public relays

Lawyer profiles — name, picture, bio, office address, geohash — are stored as Nostr **kind-0 metadata events** published to public Nostr relays, not in MIL - Online's PostgreSQL database. MIL - Online's database only stores each lawyer's `npub` and their approval status (`is_lawyer = true`).

When a lawyer updates their profile:

1. The frontend sends the address text to the Rust backend.
2. The backend geocodes it with Nominatim (OpenStreetMap), producing coordinates and a geohash.
3. The frontend publishes a kind-0 event — containing name, bio, address, and geohash — to Nostr relays.

When the Available Lawyers page loads:

1. It fetches the list of approved `npub` values from `GET /lawyers`.
2. It subscribes to Nostr relays for kind-0 events matching those public keys.
3. Each event's content fills in the lawyer's card: name, picture, address, and geohash for distance sorting.

This means lawyers own and control their profile data. MIL - Online reads it from the open relay network rather than maintaining it in a private database.

### Why relay consistency matters

Because profile data flows through relays, the publishing relay list and the reading relay list must overlap. A trailing slash difference (`wss://nos.lol/` vs `wss://nos.lol`) or a missing relay (`relay.primal.net` absent from the reading list) means a published update is never seen by the page — which is exactly the bug that caused "Profile updated!" to appear on screen while the address failed to persist after a refresh.

---

<a id="roles-personas"></a>

## 👥 Roles & Admin Personas

MIL - Online has four roles. Two are staff/admin personas that share one dashboard shell (`SuperAdminMain.tsx`). (A fifth role, Tech Admin, existed until its removal — see [Escalation & Ticketing](CLAUDE.md#escalation--ticketing-support-ticket-system) in `CLAUDE.md`.)

| Role | Account Creation | Dashboard | Key Responsibilities |
|------|------------------|-----------|---------------------|
| **End-user** | Self-register | Client home | Book lawyers, submit certificates of indigency |
| **Lawyer** | Self-register or client upgrade | Lawyer home | Accept cases, edit collaborative documents, screen indigency certificates assigned to them |
| **Super Admin** | DB-seeded only | Host Dashboard (all tabs) | Approve/reject lawyers, manage staff accounts, configure tab permissions, view audit logs |
| **Paralegal** | Super Admin invite only | Host Dashboard (lawyers, certifications, schedule) | Firm-wide vetting of lawyer applications, affidavits, and indigency certifications |

**Staff onboarding is invite-only**: Super Admin generates an invite link from `/superadmin/accounts`; the new hire opens it, generates their own Nostr keypair client-side, and lands logged in. Invite tokens expire after a configurable TTL (default one week) or can be revoked manually.

**Account lifecycle**: accounts support reversible **deactivation** (blocks login, preserves data) distinct from hard **deletion** — see `webrtc/src-rust/src/components/services/account_lifecycle.rs`.

---

<a id="mls-chat"></a>

## 💬 MLS/Marmot Encrypted Chat

1:1 async chat between a client and their lawyer is end-to-end encrypted using **MLS (Messaging Layer Security)** transported over Nostr relays — distinct from the in-session sidebar chat, which is server-readable.

- The crypto layer (`webrtc/mls-wasm`) is a standalone Rust crate — **not** part of the `src-rust` Cargo workspace — compiled to WebAssembly via `wasm-pack`, built on `mdk-core` (MIT) + OpenMLS.
- One MLS engine per logged-in user (not per conversation); state is persisted to IndexedDB via snapshot export/restore so history survives page reloads.
- The backend only tracks *that* two accounts have a conversation — never message content, plaintext or ciphertext. Nostr relays are dumb pipes for encrypted blobs.
- Known gaps (not yet hardened): no at-rest encryption of the local IndexedDB key material, no multi-device/multi-tab support.

Rebuild the WASM package whenever `mls-wasm/src/**` changes:

```bash
npm run build:mls
cd mls-wasm && cargo test        # Rust test suite (not covered by top-level cargo test)
npm run verify:mls-relay         # round-trips a message over live Nostr relays
```

Full design write-up: `webrtc/docs/mls-chat-architecture.md`.

---

<a id="account-badges"></a>

## 🏅 Account Badges

Every vouched-for role (Contact Lawyer, Paralegal, Super Admin) gets a server-authoritative **platform badge** — a DB record plus a generated JPEG. Contact Lawyers additionally get a **Nostr badge**: a Host-signed, relay-portable, addressable custom event, cryptographically verifiable against the issuing Host's key. Internal/staff roles are never broadcast to public relays. End-users do not get a badge, and neither does the now-removed Tech Admin role.

Badge issuance is tied to existing account-lifecycle events (lawyer approval, invite redemption, first Super Admin login) and is best-effort/non-fatal — a badge failure never blocks the underlying account action.

Full spec: `lawyer-badge-architecture.md` (repo root).

---

<a id="tab-authorization"></a>

## 🗂️ Tab-Based Authorization

Super Admin and Paralegal share one dashboard shell (`SuperAdminMain.tsx`). Which tabs each role can use is governed by a runtime permissions matrix (`persona_tab_permissions`), editable from `/superadmin/permissions` — this is a **real backend authorization source**, not just sidebar visibility. The matrix can only *restrict* access, never grant beyond a hard, code-defined eligibility ceiling, and Super Admin is unconditionally granted every tab it's eligible for (anti-lockout, enforced in code and by a DB constraint).

---

<a id="admin-calendar"></a>

## 📅 Admin Calendar & Task Assignment

The Host Dashboard's `schedule` tab (`AdminCalendar.tsx`) supports three kinds of `calendar_events` rows, distinguished by `event_type`:

- **`unavailable`** — a lawyer's blocked-off slots (read-only in this view; see [Roles & Admin Personas](#roles-personas)).
- **`note`** — a personal event a Paralegal creates for their own calendar.
- **`task`** — work a Super Admin assigns to a specific Paralegal, carrying a `task_status` (`pending` / `in_progress` / `done`) that the assignee updates via `TaskStatusControl.tsx`.

Edit rights are enforced server-side (`authentication::calendar_task_guard`), not just hidden in the UI: a Paralegal may edit/delete only their own non-task rows, and a Super Admin may edit/delete only tasks *they* created — a Host can never touch a Paralegal's personal event, and a Paralegal can never touch another Paralegal's row. `assignee_user_id` is validated against active, approved Paralegal accounts before a task can be created (`validate_assignee_is_paralegal`). "Not yours" and "doesn't exist" both collapse to a 404, so the endpoint can't be used to probe for other users' row IDs.

---

<a id="tickets-audit"></a>

## 🎫 Support Tickets & Audit Logging

- **Universal escalation**: any authenticated role can file a support ticket (title, body, severity) via a floating "Report an Issue" widget, with auto-collected diagnostic context (browser/OS, route, recent console errors).
- **Dual-repo GitHub routing**: every ticket is filed as a GitHub issue to one of two repos, chosen by `target_repo` (`maintainer` or `host`). `maintainer` (the MIL - Online developers' own repo) stays env-var-configured (`HOST_GITHUB_TOKEN` / `HOST_GITHUB_REPO_URL`) since it's the same for every deployment. `host` — a deployment-specific repo for operational issues (DB down, payments failing) — is configured per-Host from the dashboard (`HostGithubConfigPanel.tsx`, `PUT /api/superadmin/host_github_config`), with the API token stored encrypted at rest and never readable back through the API. The reporter can pick a target repo explicitly in the escalation widget; if omitted, the server suggests one from a fixed security-keyword allowlist (`guess_target_repo`), defaulting to `maintainer`.
- **Audit log**: a structured, fire-and-forget event log (`audit_logs`) tracks security/operational events (login failures, invite creation/redemption, permission changes, Host GitHub config updates, GitHub issue filing), queryable from `GET /api/audit_logs` (Paralegal/Super Admin only).

---

<a id="ai-screening"></a>

## 🤖 AI Screening (On-Device)

The Rust backend runs **on-device ML inference** — no external AI API — to assist screening of legal-aid documents:

- **Certificate-of-indigency screening**: a Gemma-4-E2B-IT ONNX classifier.
- **Affidavit-of-lawyer screening**: the same inference client with an OCR-extraction prompt plus a rule-based compliance check.

Both run as DB-polling background workers; the model directory is loaded once at startup and the backend **continues without workers** (rather than crashing) if it's missing. Inference results are advisory — a human reviewer still makes the approve/reject decision.

---

<a id="security-design"></a>

## 🔒 Security Design

<a id="authentication"></a>
### 🔑 Authentication (Nostr-Based Login)

We use the **Nostr challenge-response model** for authentication.

#### Supported Login Methods

* **`nsec` (private key input)**
* **Browser extensions** (e.g., nos2x)

Private key operations (signing, encryption, decryption) are performed client-side.
⚠️ The server **never receives or stores private keys**.

#### Authentication Flow

1. Client requests login.
2. Server generates a **unique challenge string**.
3. Client signs the challenge using:

   * `nsec`, or
   * a Nostr browser extension.
4. Client sends:

   * Public key
   * Signature
   * Challenge
5. Server verifies the signature against the public key.
6. If valid → authentication succeeds.

This proves ownership of the private key **without exposing it**.

---

<a id="authorization"></a>
### 🪪 Authorization (JWT-Based)

After successful Nostr authentication, the system issues:

* **Access Token (JWT)** – expires in **5 minutes**
* **Refresh Token (JWT)** – expires in **30 days**

These tokens are used for API authorization.

#### Access Token

* Short-lived
* Sent in `Authorization: Bearer <token>`
* Used for protected endpoints

#### Refresh Token

* Long-lived
* Stored securely (HTTP-only cookie recommended)
* Used only to obtain new access tokens

---

<a id="token-lifecycle-rotation"></a>
### 🔁 Token Lifecycle & Rotation

#### Normal Request Flow

1. Client sends request with Access Token.
2. Server verifies token signature & expiration.
3. If valid → request proceeds.

---

#### Expired Access Token Flow

1. Client detects expired Access Token.
2. Client calls `/refresh` endpoint with Refresh Token.
3. Server:

   * Validates Refresh Token
   * Checks database for token validity
   * Rotates the Refresh Token (issues a new one)
   * Issues a new Access Token
4. Client replaces:

   * Old Access Token
   * Old Refresh Token

🔁 **Refresh tokens are rotated on every use** to reduce replay attacks.

---

<a id="refresh-token-storage"></a>
### 🗄️ Refresh Token Storage Strategy

Refresh tokens are:

* Persisted in the server database
* Associated with a specific user
* Invalidated upon rotation

This enables:

* Token revocation
* Single-session enforcement (if needed)
* Detection of reused/stolen refresh tokens

---

<a id="security-principles"></a>
### 🛡️ Security Principles Applied

* ✅ Private keys never leave the client
* ✅ Short-lived Access Tokens (minimize exposure window)
* ✅ Refresh Token Rotation
* ✅ Server-side token validation
* ✅ Challenge-response prevents replay attacks
* ✅ Stateless access token verification (JWT)

---


<a id="setup"></a>

## ⚙️ Setup

<a id="prerequisites"></a>

### ✅ Prerequisites

Ensure the following are installed:

* **Node.js** (version pinned in `.nvmrc` — currently v22.22.0; use `nvm install && nvm use`)
* **nvm** (Node Version Manager)
* **Docker** (with Compose v2)
* **Rust** (for `src-rust` backend)
* **OpenSSL** (for HTTPS certificate generation and web server TLS configuration)
* **mkcert** (for local trusted HTTPS development)
  👉 [https://github.com/FiloSottile/mkcert](https://github.com/FiloSottile/mkcert)

---

<a id="installation"></a>

### 🚀 Installation

#### 1️⃣ Clone the Repository

```sh
git clone https://github.com/main-dev-gh/MIL-Online.git
cd MIL - Online
```

---

#### 2️⃣ Configure Environment Variables

Navigate to the `webrtc` directory:

```sh
cd webrtc/
```

Create a `.env` file:

```env
# Database (ask current developers or Ralph for connection details)
DATABASE_URL=postgres://<db_user>:<db_password>@<host>:5432/<db_name>

# Authentication & Encryption (required for backend)
JWT_SECRET=<your-jwt-secret>
AUTODRAFTER_SECRET=<32-byte-hex-secp256k1-private-key>
CHAT_ENCRYPTION_KEY=<32-byte-hex-key>

# Host operator identity (Nostr badge signing)
HOST_OPERATOR_NSEC=<host-operator-nsec>
HOST_DOMAIN=<your-instance-domain>
HOST_BADGE_RELAYS=<comma-separated-relay-urls>

# Frontend / CORS
USE_HTTPS=true
CORS_ALLOWED_ORIGINS=<comma-separated-allowed-origins>
FRONTEND_BASE_URL=http://localhost:5173
VITE_API_URL=https://localhost:6969
VITE_WS_URL_QUILL=https://localhost:1234
VITE_WS_URL_PEER=https://localhost:9000
VITE_WS_URL_PRESENCE=https://localhost:6969  # optional, falls back to VITE_API_URL
VITE_PAYWALL_SERVER_URL=http://localhost:8084
VITE_CHAT_TRANSPORT=<chat-transport-flag>

# AWS S3 (optional, legacy — migrating to GCS)
AWS_ACCESS_KEY_ID=<your-access-key>
AWS_SECRET_ACCESS_KEY=<your-secret-key>
AWS_REGION=<aws-region>

# AI screening
ORT_DYLIB_PATH=<path-to-onnxruntime-shared-lib>
SCREENING_MODEL_DIR=<path-to-screening-model>

# Paywall / Lightning (BTCPay integration)
BTCPAY_URL=<https://btcpay-server-url>
BTCPAY_API_KEY=<btcpay-api-key>
BTCPAY_STORE_ID=<btcpay-store-id>
PLATFORM_WALLET=<lawyer-lnurl-or-lightning-address>
PLATFORM_FEE_PERCENTAGE=10

# GitHub issue outbox — every support ticket is filed as a GitHub issue (optional;
# the worker self-disables if unset). These two vars are the MAINTAINER repo only; a
# deployment's own Host repo is configured separately from the Super Admin dashboard
# (see Support Tickets & Audit Logging below), not via env vars. MAINTAINER_GITHUB_TOKEN
# is still read as a deprecated fallback for HOST_GITHUB_TOKEN, for one release.
HOST_GITHUB_TOKEN=<github-token>
HOST_GITHUB_REPO_URL=<owner/repo-or-full-url>

# Optional tunables (defaults documented in CLAUDE.md / code)
# INVITE_TOKEN_TTL_HOURS, TAB_ACCESS_REFRESH_SECS, GITHUB_OUTBOX_POLL_MS,
# GITHUB_OUTBOX_BATCH, GITHUB_OUTBOX_MAX_ATTEMPTS, SCREENING_*_WORKER_POLL_MS,
# AFFIDAVIT_*_WORKER_POLL_MS
```

---

#### 3️⃣ Generate mkcert Keys

```sh
mkcert -install
mkcert localhost 127.0.0.1 ::1
```

This generates:

* `localhost+2.pem` → Certificate
* `localhost+2-key.pem` → Private key

> **Note:** If `cargo run` in `src-rust/` later fails with a TLS/certificate-not-found error, the Rust backend looks for `localhost+2.pem` / `localhost+2-key.pem` relative to `src-rust/`, but mkcert generates them in `webrtc/`. Symlink them in as needed:
> ```sh
> cd src-rust
> ln -s ../localhost+2.pem localhost+2.pem
> ln -s ../localhost+2-key.pem localhost+2-key.pem
> cd ..
> ```

> **Testing from a phone / another device on your LAN:** the cert generated above is only valid for
> `localhost`, `127.0.0.1`, and `::1` — a phone connecting to your machine's LAN IP (e.g.
> `https://192.168.x.xx:xxxx`) will get a TLS hostname-mismatch error even with the mkcert CA trusted,
> because the certificate itself has no SAN entry for that IP. To fix this:
> 1. Regenerate the cert **including your LAN IP** as an extra argument:
>    ```sh
>    mkcert localhost 127.0.0.1 ::1 192.168.x.xxx  # replace with your actual LAN IP
>    ```
>    Re-run the symlink step above afterward if you also run the backend from `src-rust/`.
> 2. Install the mkcert root CA on the phone: find it with `mkcert -CAROOT`, then transfer the
>    `rootCA.pem` file to the phone (AirDrop, email, USB, etc.) and install it as a trusted certificate
>    via the phone's Settings app. Without this step, the phone will still reject the certificate even
>    though the SAN now matches, since it doesn't yet trust the CA that signed it.
> 3. Also make sure your backend's `CORS_ALLOWED_ORIGINS` (`webrtc/.env`) includes the phone's exact
>    origin (`http://`/`https://` + your LAN IP + port) — a missing/mismatched CORS entry causes a
>    generic Axios "Network Error" on login/API calls that looks identical to a TLS failure, so if
>    login still fails after steps 1–2, check this next.

---

#### 4️⃣ Install Dependencies

**Frontend & Node backend:**

```sh
nvm install # Installs Node.js version from .nvmrc file (if present)
nvm use # Switches to that Node.js version
npm install
```

**Rust backend:**

> **Note:** This project uses a `rust-toolchain.toml` file to pin the Rust version and required components.  
> Please ensure you have [rustup](https://rustup.rs/) installed.  
> When you run any `cargo` command in `src-rust/`, rustup will automatically download and use the correct Rust version and tools for our development.

```sh
cd src-rust
cargo build
```

> **Rust update policy:**  
> Update the Rust toolchain every few months or when needed for new features, security, or dependencies.  
> Always test and coordinate updates with the team before upgrading.

---

#### 5️⃣ Connect to the Database

Before starting the services, make sure you can connect to the PostgreSQL database.

You may use **DBeaver** or any database management system (DBMS) of your choice.

---

##### 🔹 Option A: Connect Using DBeaver (GUI)

1. Open **DBeaver**
2. Click **New Database Connection**
3. Select **PostgreSQL**
4. Enter the following details:

```
Host: 192.168.1.74
Port: 5432
Database: auto_db
Username: auto_admin
Password: [redacted] password provided by current developers or Ralph)
```

5. Click **Test Connection**
6. Click **Finish**

If successful, you should see the `auto_db` database in your navigator.

---

##### 🔹 Option B: Using JDBC URL (For DBeaver Advanced Config)

You may also configure it using a JDBC URL:

```
jdbc:postgresql://192.168.1.74:5432/auto_db
```

Then provide:

```
Username: auto_admin
Password: [redacted] password provided by current developers or Ralph)
```

---

##### 🔹 Option C: Using a Connection String (App Configuration)

If connecting from your application (e.g., Rust, Node, etc.), use:

```
postgres://auto_admin:<yourpassword>@192.168.1.74:5432/auto_db
```

Example format:

```
postgres://postgres:yourpassword@localhost:5432/your_db_name
```

> ⚠️ Make sure the database server is running and accessible before starting the backend.

---

#### 6️⃣ Configure Paywall (Lightning Payments)

The paywall service enables non-custodial Lightning Network payments for consultations. Add these environment variables to your `.env`:

```env
# BTCPay Server configuration
BTCPAY_URL=https://<YOUR_BTCPAY_INSTANCE>/
BTCPAY_API_KEY=<YOUR_BTCPAY_API_KEY>
BTCPAY_STORE_ID=<YOUR_BTCPAY_STORE_ID>
PLATFORM_WALLET=<YOUR_LIGHTNING_ADDRESS>
PLATFORM_FEE_PERCENTAGE=10
```

> **Note:** Replace placeholders with actual values:
> - `BTCPAY_URL`: Your BTCPay Server instance URL (e.g., `https://btcpay.example.com/`)
> - `BTCPAY_API_KEY`: API key generated in BTCPay Server settings
> - `BTCPAY_STORE_ID`: Store ID from BTCPay Server
> - `PLATFORM_WALLET`: Your platform's Lightning address (e.g., `platform@example.com`)
> - `PLATFORM_FEE_PERCENTAGE`: Platform service fee (default 10%)

#### How Split Payments Work

The **split payment system** enables clients to pay consultations via Lightning without the platform ever holding the lawyer's funds:

1. **Client initiates booking** → selects Lightning payment method.
2. **Two invoices generated**:
   - **Attorney invoice** — BOLT11 from the lawyer's own Lightning wallet (client pays lawyer directly).
   - **Platform fee invoice** — BOLT11 from BTCPay (client pays platform's 10% fee).
3. **Client scans both QRs** in any order.
4. **Platform checks payment status** every 3 seconds:
   - When lawyer's wallet supports LUD-21: meeting link released after both invoices paid.
   - When lawyer's wallet lacks LUD-21: meeting link released after platform fee paid (lawyer verifies externally).
5. **Meeting link released** → slot automatically booked + lawyer notified via Nostr DM.

See [SPLIT_PAYMENT_FLOW.md](./docs/SPLIT_PAYMENT_FLOW.md) for detailed architecture and troubleshooting.

#### 7️⃣ Start Services

**Frontend (inside `webrtc/`):**

```sh
nvm use
npm run dev
```

**Rust backend (separate terminal):**

```sh
cd src-rust
cargo run
```

**Paywall service (separate terminal, from `webrtc/`):**

```sh
cd src-rust/paywall
cargo run
```

The paywall runs on port `8084` (configurable via environment).

---

<a id="tests"></a>

## 🧪 Tests



<a id="tests-overview"></a>
### 1️⃣ Overview

This project uses **containerized integration testing** to validate:

* Database connectivity
* API behavior
* JWT authentication
* End-to-end request flow

Testing runs inside Docker using:

1. PostgreSQL 16
2. Rust backend (Actix Web)
3. Postman & Newman test runner
4. Act (local GitHub Actions simulation)

---

<a id="tests-prerequisites"></a>
### 2️⃣ Testing Prerequisites

#### Docker

```bash
docker --version
docker compose version
```

---

#### Rust

```bash
rustc --version
cargo --version
```

---

#### SQLx CLI

```bash
cargo install sqlx-cli --no-default-features --features postgres
```

Verify:

```bash
cargo sqlx --help
```

---

#### Act (Optional)



```bash
curl https://raw.githubusercontent.com/nektos/act/master/install.sh | sudo bash
```

Verify:

```bash
act --version
```

---

<a id="postman-setup"></a>
### 3️⃣ 👮 Postman


You can use Postman to manually test and explore the API endpoints. The project provides ready-to-use Postman files:

- **Collections:** `webrtc/postman/collections/*.json` (one file per route domain — auth, tickets, invites, etc.)
- **Environment:** `webrtc/postman/environment.json`

#### Importing Collections & Environment

1. **Open Postman** (desktop or web).
2. **Import the Collections:**
   - Click **Import** > **Upload Files** > select all files in `webrtc/postman/collections/`.
3. **Import the Environment:**
   - Click **Environments** (gear icon) > **Import** > select `environment.json`.
4. **Select the Environment** from the dropdown before sending requests.

#### Exporting Collection & Environment

1. Click the three dots (`...`) next to the collection or environment.
2. Select **Export**.
3. Choose the recommended format (v2.1 for collections).
4. Save the file for sharing or version control.

---

#### JWT Token Generation in Pre-request Script


This project uses a custom Postman pre-request script to generate a JWT access token (and optionally a refresh token) and set it in the HTTP Authorization header for authentication. The script is embedded in the collection and runs automatically before requests that require authentication.

**How it works:**

- The script generates a JWT access token using the `CryptoJS` library and the secret from the environment variable `JWT_SECRET`.
- The payload includes fields like `sub`, `user_id`, `role`, `exp`, and `token_type` (either `access` or `refresh`).
- The JWT is signed using HMAC SHA256 and encoded in Base64url.
- The token is set in the `Authorization` header as `Bearer <token>`.

**Example Pre-request Script:**

```javascript
(function () {
  const now = Math.floor(Date.now() / 1000);

  const CryptoJS = require("crypto-js");

  const payload = {
    sub: "123",
    user_id: 27,
    role: "client",
    exp: Math.floor(Date.now() / 1000) + 3600,
    token_type: "access"
  };

  const secret = pm.environment.get("JWT_SECRET");

  if (!secret) {
    throw new Error("JWT_SECRET is not set in environment");
  }

  const header = {
    alg: "HS256",
    typ: "JWT"
  };

  function base64url(source) {
    return CryptoJS.enc.Base64.stringify(source)
      .replace(/=+$/, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  }

  const encodedHeader = base64url(
    CryptoJS.enc.Utf8.parse(JSON.stringify(header))
  );

  const encodedPayload = base64url(
    CryptoJS.enc.Utf8.parse(JSON.stringify(payload))
  );

  const signatureInput = encodedHeader + "." + encodedPayload;

  const signature = CryptoJS.HmacSHA256(signatureInput, secret);

  const encodedSignature = base64url(signature);

  const jwtToken = `${encodedHeader}.${encodedPayload}.${encodedSignature}`;

  pm.request.headers.upsert({
    key: "Authorization",
    value: `Bearer ${jwtToken}`
  });

})();
```

---

<a id="local-integration-testing"></a>
### 4️⃣ 🐳 Local Integration Testing (Docker Compose)

### 1️⃣ Create Test Environment File

Under ```webrtc/```, create:

```
.env.test
```

Paste:
```env
USE_HTTPS=false
DATABASE_URL=postgres://<test_user>:<test_password>@test-db:5432/auto_drafter_test
JWT_SECRET=<your-test-jwt-secret>
AUTODRAFTER_SECRET=<32-byte-hex-secp256k1-private-key-for-testing>
CHAT_ENCRYPTION_KEY=<32-byte-hex-key-for-testing>

POSTGRES_DB=auto_drafter_test
POSTGRES_USER=<test_user>
POSTGRES_PASSWORD=<test_password>
```

> **Note:** The initial database schema and test data are loaded from the SQL dump file located at:
>
> ```
> webrtc/db/dump.sql
> ```
>
> The DB container automatically uses this file to populate the database on startup.

---

### 2️⃣ Build Containers

```bash
docker compose build
```

---

### 3️⃣ Run Integration Tests

```bash
docker compose --env-file .env.test up --exit-code-from newman --abort-on-container-exit
```

---

<a id="simulating-ci-with-act"></a>
### 5️⃣ 🧪 Simulating CI with Act

### 1️⃣ Run Act

```bash
act push --secret-file webrtc/.env.test
```

This will:

* Simulate a `push` event
* Load secrets
* Run `.github/workflows/*.yml`
* Execute Docker-based tests
* Output CI-style logs locally

---

<a id="database-updates-sqlx-cache"></a>
### 6️⃣ 🗄 Database Updates & SQLx Cache

After any schema change:

```bash
cd src-rust
cargo sqlx prepare
```

Updates:

```
.sqlx/
```

Required after:

* Adding tables
* Changing columns
* Updating constraints

Failure to update `.sqlx` may cause compile-time errors.

---

<a id="testing-methods-summary"></a>
## 📋 Testing Methods Summary

| Method         | Purpose                   | Command                                                                                    |
| -------------- | ------------------------- | ------------------------------------------------------------------------------------------ |
| Docker Compose | Local integration testing (API + DB + Newman tests) | `docker compose --env-file .env.test up --exit-code-from newman --abort-on-container-exit` |
| GitHub Actions CI | Actual CI workflow (integration-tests + code-quality jobs) | Triggered on push/PR to `main`; see `.github/workflows/ci.yaml` |
| Act            | Simulate GitHub Actions locally   | `act push --secret-file webrtc/.env.test`                                                  |

---

<a id="file-tree"></a>
## 🗂️ File Tree 
```
MIL-Online/
├── .github/
│   ├── workflows/ci.yaml      # Docker Compose + Newman integration tests, code-quality job
│   └── instructions/          # error-handling.instructions.md, etc.
└── webrtc/
    ├── src/
    │   ├── main.tsx              # Entry, routes
    │   ├── App.tsx                # Landing / nav
    │   ├── config/
    │   │   └── api.ts             # VITE_* env (API_URL, WS URLs)
    │   ├── constants/
    │   │   └── texts.ts           # Long static strings (help text, copy)
    │   ├── components/
    │   │   ├── Routes/            # Router, ProtectedRoute
    │   │   ├── SessionPage.tsx    # Session UI (Quill + Video + Chat)
    │   │   ├── Video/             # VideoConference, WebRTC
    │   │   ├── Quill/             # QuillEditor (Yjs)
    │   │   ├── Chat/              # Chat sidebar
    │   │   ├── Admin/             # Sidebar, Calendar (AdminCalendar.tsx + task assignment), Auth, Approvals
    │   │   ├── Client/            # Home, Lawyers, Calendar, Auth
    │   │   ├── Feed/              # Nostr feed integration
    │   │   ├── Screening/         # Lawyer screening / affidavit checks
    │   │   ├── SuperAdmin/        # Shared Host Dashboard shell (Super Admin/Paralegal), incl. HostGithubConfig/ panel
    │   │   ├── Badge/             # AccountBadgePage.tsx
    │   │   ├── ProfileSettings/   # User profile configuration
    │   │   ├── (mlsEngine.ts, mlsEngineShared.ts, mlsChatSocket.ts, mlsTransport.ts, mlsStateCache.ts — MLS chat)
    │   │   ├── States/            # Zustand (Global, Auth, Quill, Nostr, Feed)
    │   │   ├── Utils/              # RoomUtils, apiClient, MediaTrack, Nostr, etc.
    │   │   ├── Props/             # Shared prop-type definitions
    │   │   ├── css/               # Per-component styles
    │   │   └── ...
    │   └── ...
    ├── src-rust/                  # Rust backend workspace (2 crates)
    │   ├── src/                   # main backend (auth, lawyers, bookings, chat)
    │   └── paywall/               # Lightning/BTCPay payment microservice
    ├── mls-wasm/                  # Standalone Rust crate (NOT in src-rust workspace) — MLS/Marmot engine → WASM
    ├── src/mls-wasm-pkg/          # Generated wasm-pack output (built via `npm run build:mls`)
    ├── db/
    │   ├── dump.sql                # full Postgres schema, loaded on container startup
    │   └── INSTRUCTIONS.md
    ├── docs/                      # e.g. CAMERA_MIC_CLEANUP.md, TESTING.md
    ├── postman/                   # Newman/Postman API tests
    ├── docker-compose.yaml        # DB + backend + newman
    ├── Dockerfile.backend         # Backend dockerfile
    ├── vite.config.ts
    ├── package.json
    └── README.md
```

---

<a id="version-history"></a>
## 🧾 Version History

### Unreleased
- **Admin Calendar & task assignment** — Super Admin assigns tasks to Paralegals with status tracking (`pending`/`in_progress`/`done`); Paralegals also manage their own personal calendar events; edit rights enforced server-side per-row, not just in the UI
- **Dual-repo GitHub ticket routing** — tickets route to either the maintainers' repo (env-configured) or a per-deployment Host repo (dashboard-configured, encrypted token at rest), replacing the earlier single-repo GitHub issue outbox
- **Account lifecycle** — reversible deactivation and hard deletion, generalized from lawyers to Paralegals
- **Account badges** — platform badges (all vouched-for roles) + Nostr-signed badges (lawyers), superseding the lawyer-only `lawyer_badges`
- **Tab-based authorization** — `persona_tab_permissions` promoted from sidebar visibility to a real backend authorization source, with a hard eligibility ceiling and anti-lockout guarantees for Super Admin
- **Support ticketing & audit logs** — universal escalation widget, structured audit trail
- **AI screening** — on-device ONNX inference for indigency certificates and lawyer affidavits
- **Chat** — 1:1 client↔lawyer chat migrated to end-to-end encrypted MLS/Marmot (superseding an earlier Nostr DM design)
- **Paywall** — Lightning forwarding retry loop for missed payments
- **Lawyer onboarding** — IBP HTML-parsing verification for Philippine bar credentials

---