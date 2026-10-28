<a id="readme-top"></a>

# MoreInLaw — Web App

A document and collaboration platform for law firms, built with **React** and a **Rust** backend.
Lawyers and clients meet over video, write documents together in real time, chat, book
consultations and pay in Bitcoin. Staff use a shared dashboard to approve lawyers and review
legal-aid applications.

Sign-in is a **keypair, not a password**, and the private 1:1 chat is **end-to-end encrypted**.

## 📑 Contents

**Get it running** ⭐
[Repository layout](#layout) ·
[Prerequisites](#prerequisites) ·
[Setup](#setup) ·
[Run it](#run) ·
[Developer scripts](#dev-scripts)

**Working on it**
[Non-negotiables](#non-negotiables) ·
[Tests](#tests) ·
[What CI runs](#ci) ·
[Debugging](#debugging) ·
[Branching](#branching)

**Reference**
[Architecture](#architecture) ·
[Tech stack](#tech-stack) ·
[Roles](#roles) ·
[Identity (Nostr)](#identity) ·
[The two chats](#chats) ·
[Tab permissions](#tab-permissions) ·
[Calendar and tasks](#calendar) ·
[Referrals](#referrals) ·
[Legal-aid screening](#screening) ·
[Badges](#badges) ·
[Tickets and audit log](#tickets) ·
[Payments](#payments) ·
[Security](#security) ·
[File tree](#file-tree) ·
[Glossary](#glossary) ·
[Version history](#history) ·
[License](#license) ·
[Links](#links)

---

<a id="layout"></a>
## 📦 Repository layout

```text
MIL-Online/
├── webrtc/               # ← the app. Every command below runs from here.
├── db/migrations/        # numbered SQL migrations, shared across branches
├── docs/                 # feature write-ups with screenshots
├── db_backups/           # real database dumps, ~30 MB each. Do not add more
└── .github/              # CI, error-handling rules, PR conventions
```

> 📁 **Working directory.** Almost all work happens in `webrtc/`. Running `npm` from the
> repository root fails with "no package.json found".

<a id="prerequisites"></a>
## ✅ Prerequisites

- **Node.js**: the version in `.nvmrc` (v22.22.0). Install with `nvm install && nvm use`.
- **Rust**: via [rustup](https://rustup.rs/). `src-rust/rust-toolchain.toml` pins the version, so
  any `cargo` command there fetches the right one.
- **Docker** with Compose v2, for the integration tests.
- **mkcert**, for trusted HTTPS on localhost: <https://github.com/FiloSottile/mkcert>
- **OpenSSL**.
- **wasm-pack**, only if you change `mls-wasm/`.

<a id="setup"></a>
## ⚙️ Setup

### 1. Clone

```sh
git clone https://github.com/main-dev-gh/MIL-Online.git
cd MIL-Online/webrtc
```

### 2. Create your `.env`

```sh
cp .env.example .env
```

`.env.example` lists every setting with notes, and is the list to trust. To get the app running,
fill in at least:

| Setting | What it is |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string (ask the team) |
| `JWT_SECRET` | Signs sign-in tokens. The backend and the Yjs server must use the same value |
| `AUTODRAFTER_SECRET` | The maintainer key: a 32-byte secp256k1 private key in hex. Signs Host-level directory announcements and is required at startup. Lawyer badges are signed with the Host's own key, `HOST_OPERATOR_NSEC`, instead |
| `CHAT_ENCRYPTION_KEY` | 32-byte hex key. The backend refuses to start without it |
| `VITE_API_URL`, `VITE_WS_URL_QUILL`, `VITE_WS_URL_PEER` | Where the frontend finds each service |

Payments, AI screening, GitHub tickets and file storage each have their own settings. All are
optional: leave them out and that feature switches itself off instead of crashing.

> 🛑 **A fresh database has no accounts.** Super Admin is the only role that can invite paralegals
> or configure the instance. Set `BOOTSTRAP_SUPER_ADMIN_NPUB` to your own npub before the first
> start. It is ignored once any Super Admin exists.

### 3. Make local HTTPS certificates

Run these in `webrtc/`:

```sh
mkcert -install
mkcert -cert-file localhost+2.pem -key-file localhost+2-key.pem localhost 127.0.0.1 ::1
```

Always pass `-cert-file` and `-key-file`. Every service (Vite, Yjs, PeerJS, the backend and the
paywall) looks for exactly `localhost+2.pem` and `localhost+2-key.pem`, but mkcert names its files
after the number of addresses you give it: add one address and it writes `localhost+3.pem`, which
nothing finds. The fixed names keep them right however many addresses you list.

Leave both files in `webrtc/`. The backend and the paywall start from `src-rust/` and look in
`webrtc/` on their own, so no links are needed. To keep the files elsewhere, set `TLS_CERT_PATH`
and `TLS_KEY_PATH` (backend and paywall) and `SSL_CERT` and `SSL_KEY` (Yjs and PeerJS). To skip
HTTPS entirely, set `USE_HTTPS=false`.

**Testing from a phone on the same network** needs three extra things, because the certificate
above only covers this computer:

1. Add your computer's network address, with the same fixed names:
   `mkcert -cert-file localhost+2.pem -key-file localhost+2-key.pem localhost 127.0.0.1 ::1 192.168.x.x`
2. Install mkcert's root certificate on the phone. Find it with `mkcert -CAROOT`, copy `rootCA.pem`
   across, and trust it in the phone's settings.
3. Add the phone's exact address to `CORS_ALLOWED_ORIGINS`. A missing entry looks like a network
   error at login and is easy to mistake for a certificate problem.

**If something still fails:**

| What you see | Cause and fix |
|---|---|
| Browser says the connection is not private | The mkcert root isn't trusted. Run `mkcert -install` again. On Linux, install `libnss3-tools` first (`sudo apt install libnss3-tools`) so Chrome and Firefox get it, then restart the browser |
| A service exits saying it can't load `localhost+2.pem` | The files are missing or named `localhost+3.pem`. Recreate them with the fixed-name command above, in `webrtc/` |
| Works on this computer, fails on the phone | Your network address isn't in the certificate, the phone doesn't trust `rootCA.pem`, or the address is missing from `CORS_ALLOWED_ORIGINS` |
| It worked yesterday and fails today | Your network address changed. Recreate the certificate with the new address |
| A client stuck on "Connecting..." in a video room | Yjs or PeerJS can't reach the backend over HTTPS. Check `VITE_API_URL` and that the backend is running |

### 4. Install dependencies

```sh
nvm install && nvm use
npm install
cd src-rust && cargo build && cd ..
```

### 5. Connect to the database

The app needs PostgreSQL 16. Use the team's shared development database (ask a developer for the
host, name and password) or run your own, then set it in `.env`:

```text
DATABASE_URL=postgres://<user>:<password>@<host>:5432/<database>
```

Check it is reachable before starting the backend.

> ⚠️ **The shared dev database lags behind the migrations.** `db/dump.sql` is the full schema that
> Docker and CI load. `db/migrations/SHARED_DB_CATCHUP.md` explains how to catch the shared
> database up, including the changes deliberately left out because they would delete real rows.

<a id="run"></a>
## ▶️ Run it

```sh
npm run dev
```

This starts **five** processes together: Vite, Yjs, PeerJS, the Rust backend and the paywall. It
first runs `kill-ports` to free any port a previous run left stuck.

> ⚠️ Use either `npm run dev` or separate terminals, **never both**. `npm run dev` already runs the
> backend and the paywall, so an extra `cargo run` fails with port 6969 (or 8084) in use. To watch
> the backend's logs on their own, run the pieces separately instead:
>
> ```sh
> npm run frontend & npm run yjs & npm run peerjs   # terminal 1
> npm run backend                                   # terminal 2 (cargo run on 6969)
> npm run paywall                                   # terminal 3 (8084, payments and pro bono)
> ```

| Process | Port | Job | If it stops |
|---|---|---|---|
| Vite (frontend) | 5173 | Serves the React app | Nothing loads |
| Yjs server | 1234 | Syncs shared documents | Editing stops; video and chat keep working |
| PeerJS server | 9000 | Introduces video peers | New calls cannot start; existing ones may continue |
| Rust backend | 6969 | API, database, login | API calls fail |
| Paywall | 8084 | Bitcoin payments | Payments fail; nothing else does |

<a id="dev-scripts"></a>
### Developer scripts

| Command | What it does |
|---|---|
| `npm run dev` | All five processes at once |
| `npm run lan` | Built frontend + Yjs + PeerJS, for testing from another machine |
| `npm run frontend` / `yjs` / `peerjs` / `backend` / `paywall` | One process alone, to isolate which layer is failing |
| `npm run kill-ports` | Frees 1234, 5173, 6969, 8084 and 9000 |
| `npm run build` | Builds the `mls-wasm` package, then `tsc -b`, then Vite |
| `npm run build:mls` | Rebuilds `mls-wasm` into `src/mls-wasm-pkg` |
| `npm run verify:mls*` | Checks the built chat engine, some against live Nostr relays |
| `npm run lint` | ESLint |
| `npm test` | Jest |

<a id="non-negotiables"></a>
## 🚨 Non-negotiables

### Write every schema change twice

Add a migration in `db/migrations/` for existing databases **and** mirror it into
`db/dump.sql`. Docker and CI load only `dump.sql`, so a migration alone never reaches them. The
`migrations` CI job fails the PR if the two disagree. Run it first with
`bash scripts/check-migrations.sh` (Docker and python3, about a minute).

### Migration numbers are shared across branches

Two branches cut from the same point pick the same number. Check which numbers other branches
have taken before creating the file: the table in `docs/Change-Code-docs.md` and GitHub issue #253.
**Once a migration merges to `main` it is frozen.** The deploy tracks applied files by name, so a
renamed file runs twice and an edited one never reaches a server that already ran it. Fix forward
with a new migration. Migrations must be re-runnable and must not contain `BEGIN`, `COMMIT` or
`CONCURRENTLY`.

### Apply the migration, then `cargo sqlx prepare`

```sh
psql "$DATABASE_URL" -f ../db/migrations/0XX_name.sql
cd src-rust && cargo sqlx prepare
```

`prepare` rewrites `.sqlx/`, which Docker builds rely on (`SQLX_OFFLINE=true`). Run it before the
migration is applied and it fails on tables that do not exist yet.

The table that looks like it records applied migrations (`_sqlx_migrations`) is a dead leftover
and lies. To check whether one landed, look for the thing it created: `\dt`, `\d+ <table>`, `\di <index>`.

### Type-check with `npx tsc -b`

Not `tsc --noEmit`. The root `tsconfig.json` only has project references, so `--noEmit` checks an
empty program and always passes.

### One error shape, everywhere

```json
{ "error": "human-readable message", "code": "MACHINE_CODE", "details": {} }
```

`details` never carries SQL or stack traces. Read
`.github/instructions/error-handling.instructions.md` before editing backend or frontend error
handling. The frontend narrows errors with `extractApiError(err)`.

### Never compare a role to the literal `"super_admin"`

The role is being renamed `host`. In Rust use `structs/roles.rs` (`is_host_role`,
`canonical_role`); in the browser use `normalizeWireRole`.

### A lawyer token does not mean an approved lawyer

Every privileged lawyer endpoint checks approval in the database
(`require_approved_lawyer_role`), never the token.

<a id="tests"></a>
## 🧪 Tests

Run these before pushing:

```sh
npx tsc -b
npm test
npm run lint

cd src-rust && cargo fmt --check && cargo clippy && cargo test --workspace --lib --bins
```

Plain `cargo test` builds only the root crate and skips `paywall`. Use `--workspace`.
`mls-wasm` is not in that workspace: run `cd mls-wasm && cargo test` for it.

### Integration tests (Docker)

These start a real database and backend and send real HTTP requests. First time on a machine:

```sh
./scripts/setup-docker.sh
```

It checks Docker is installed and running and creates `.env.test` with throwaway keys. It does
**not** install Docker. See `scripts/README.md`. Then:

```sh
./postman/run-all.sh                  # every collection, one after another

COLLECTION_FILE=tickets.json docker compose --env-file .env.test up \
  --exit-code-from newman --abort-on-container-exit     # one, as a CI job does
```

Collections live in `postman/collections/`, one file per group of endpoints. Read
`postman/README.md` before adding tests: it covers naming, forging tokens in a pre-request script
and fixtures. To explore by hand in Postman, import every collection plus
`postman/environment.json` and select that environment before sending.

<a id="ci"></a>
## 🤖 What CI runs

`.github/workflows/ci.yaml` runs on pushes and pull requests to `main`, on a self-hosted runner.

| Job | What it does | Fails on |
|---|---|---|
| `build-backend` | Builds the backend image once for the other jobs | A build error |
| `integration-tests` | One parallel run per collection file, each with its own database | Any failed request |
| `migrations` | Merged migrations unchanged; new ones apply cleanly, twice; result equals `dump.sql` | Any of those |
| `code-quality` | `cargo sqlx prepare`, `fmt --check`, `clippy`, `cargo test` | `cargo test` only |
| `frontend` | `npm run build`, the `verify:mls*` scripts, ESLint, Jest | Build, lint errors, a failing test |
| `deploy` | On pushes to `main` only, after the five above pass: pushes images and rolls the test VM, with automatic rollback | A failed health check |

Keep the `integration-tests` matrix in step with the files in `postman/collections/`: a missing
file is a collection nothing runs, and a dangling entry is a permanently red leg.

The runner machine occasionally crashes under peak load (random `rustc` or `npm` SIGSEGV). That
is hardware, not code: use "Re-run failed jobs".

To run the workflow locally, install [act](https://github.com/nektos/act):

```sh
act push --secret-file .env.test
```

<a id="debugging"></a>
## 🔍 Debugging

- **Isolate the layer.** Run `npm run frontend`, `yjs`, `peerjs` and `backend` separately. Each
  reconnects on its own with backoff when another restarts.
- **Port stuck?** `npm run kill-ports`.
- **Video will not connect?** Every participant sees a floating diagnostics panel. In the console,
  `__videoDiag()` prints the details and `__videoDiagSave()` exports them. Collect the export from
  **every** participant; one side cannot tell "they sent nothing" from "we rejected it". How to
  read it: `docs/networking/video-connection-diagnostics.md`.
- **A profile saved but looks unchanged after refresh?** The relays you publish to and read from
  must overlap. `wss://nos.lol/` and `wss://nos.lol` are different.
- **Chat history gone after reload?** Start at `docs/chat/persistence-explained.txt`.

<a id="branching"></a>
## 🌿 Branching

Do not commit to `main`. Branch from it and use conventional commits
(`feat(auth): add extension login`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`).

```sh
git checkout main && git pull
git checkout -b your-name/what-you-are-doing
git push -u origin your-branch-name
```

<a id="architecture"></a>
## 🏗️ Architecture

![MoreInLaw architecture: the browser app, the Rust backend and its database, and the side services for documents, video, payments, relays, tickets and files](docs/architecture.svg)

The **browser** talks to one **Rust backend** (Actix Web, port 6969) for everything that needs a
database, and directly to a few helpers: Yjs for shared documents, PeerJS and coturn for video,
the paywall for payments, and Nostr relays for private chat and profiles. Video is peer to peer
and private chat is end to end encrypted, so neither passes through the backend.

| Path | What lives there |
|---|---|
| `src-rust/src/main.rs` | Routes, middleware, database pool, background workers |
| `src-rust/src/components/api/` | Request handlers |
| `src-rust/src/components/authentication/` | JWT, Nostr login, role and tab guards |
| `src-rust/src/components/services/` | Workers and helpers: screening, badges, ticket outbox, storage |
| `src-rust/paywall/` | The payment service |
| `mls-wasm/` | Private-chat engine, compiled to WebAssembly |
| `src/components/` | One folder per screen area |
| `src/components/States/` | Zustand stores |
| `src/config/api.ts` | Every `VITE_*` setting |

<a id="tech-stack"></a>
## 🧱 Tech stack

| Area | Choice |
|---|---|
| Frontend | React 18, TypeScript, Vite 8, React Router 7, Zustand |
| Components | Material UI 9 (with MUI icons and X Data Grid), Emotion |
| Calendar | `@event-calendar/core` |
| Video | PeerJS full mesh, self-hosted coturn relay |
| Editor | Quill 2, y-quill, Yjs, y-websocket |
| Backend | Rust, Actix Web, PostgreSQL 16 |
| Payments | Rust service in `src-rust/paywall/`, BTCPay Server |
| Identity | nostr-tools |
| Private chat | `mls-wasm` on `mdk-core` and OpenMLS |
| Local AI | ONNX Runtime with a quantized Gemma-4-E2B-IT model |
| Face check | face-api.js, react-camera-pro |
| Files | jspdf, quill-to-word, dompurify |
| Tests | Jest, Postman/Newman in Docker |

<a id="roles"></a>
## 👥 Roles

Four roles. Two are staff and share one dashboard.

| Role | How the account is made | Main tasks |
|---|---|---|
| Client | Signs up | Books lawyers, applies for free legal help |
| Lawyer | Signs up, or a client upgrades | Takes cases, edits documents, reviews applications sent to them |
| Super Admin | Added straight to the database | Approves lawyers, manages staff, sets tab permissions, reads the audit log |
| Paralegal | Invited by a Super Admin | Reviews lawyer applications and legal-aid applications across the firm |

Staff accounts are invite-only. A Super Admin makes an invite link; the new hire opens it, their
keypair is generated in their own browser, and they land signed in. Links expire (one week by
default) and can be cancelled. Accounts can be **switched off** (login blocked, data kept) or
**deleted**; these are separate actions.

<a id="identity"></a>
## 🔑 Identity and profiles (Nostr)

[Nostr](https://nostr.com) is used for two things: proving who someone is, and storing lawyer
profiles.

**Signing in.** Every user has a keypair: a public key (`npub`) and a private key (`nsec`). The
private key never leaves the device.

1. The server sends a random string.
2. The browser signs it with the private key.
3. The server checks the signature against the public key.

A valid signature proves the user holds the key. There is no password to store or leak.

**Lawyer profiles.** Name, picture, bio and office address are published to public Nostr relays,
not kept in our database. We store only the public key and whether the lawyer is approved, so
lawyers own their profile data.

<a id="chats"></a>
## 💬 The two chats

They are separate systems, switched independently, and **both default to end-to-end encrypted**.

| | Private 1:1 chat | In-session sidebar chat |
|---|---|---|
| Where | Between a client and their lawyer, any time | Beside the video and document during a session |
| Default | MLS over Nostr relays | MLS, fanned out to each participant |
| Setting | `VITE_CHAT_TRANSPORT` | `VITE_ROOM_CHAT_TRANSPORT` |
| Opt-out | `websocket` (server can read it) or `nostr` | `yjs` (no encryption beyond TLS) |

An unrecognized `VITE_CHAT_TRANSPORT` falls back to `mls`, never to `websocket`, so a typo cannot
quietly downgrade private communications. For the private chat the backend records only *that*
two people have a conversation, never what was said.

The encryption code is in `mls-wasm/`, which is **not** in the `src-rust` workspace. Rebuild it
whenever `mls-wasm/src/**` changes:

```sh
npm run build:mls                # also part of `npm run build`
cd mls-wasm && cargo test
npm run verify:mls-relay         # sends a real message through live relays
```

Known gaps: MLS keys in the browser's IndexedDB are not encrypted at rest, one account cannot
use two devices or tabs at once, and Nostr relays cannot delete old key packages. Both transports
currently need an `nsec` login; browser-extension signers are not supported yet. Design notes:
`docs/chat/mls-chat-architecture.md`.

<a id="tab-permissions"></a>
## 🗂️ Dashboard tab permissions

Super Admin and Paralegal share one dashboard shell. The table `persona_tab_permissions`
decides which tabs each role may open, editable at `/superadmin/permissions`. It is a real
permission check, not a hidden menu: the backend consults the same table. Two rules keep it safe:

- It can only take access away, never grant more than the list fixed in code allows
  (`TAB_ELIGIBILITY`).
- Super Admin always keeps every tab it is allowed. This is enforced in code and by a database
  constraint, so nobody can lock themselves out.

`accounts` and `tab_permissions` are Super Admin only: both are privilege delegation.

<a id="calendar"></a>
## 📅 Calendar and task assignment

The schedule tab holds three kinds of entries: **unavailable** (a lawyer's blocked-off time,
read-only here), **note** (a Paralegal's own) and **task** (work a Super Admin gives a named
Paralegal, with status pending, in progress or done). The backend enforces who may edit what: a
Paralegal only their own notes, a Super Admin only tasks they created. Asking for an entry that is
not yours returns the same "not found" as one that does not exist, so the endpoint cannot be used
to discover other people's entries. Times are stored and compared in UTC.

<a id="referrals"></a>
## 🤝 Referrals

A lawyer can refer a booked matter to another approved lawyer from the Counsel tab. The other
lawyer sees it in their notifications and accepts or declines. For now the fee stays with the
referring lawyer and the two settle it in chat; nothing is paid out automatically.

<a id="screening"></a>
## ⚖️ Legal-aid screening

Clients apply for free help by submitting a certificate of indigency. Applications go to the
assigned lawyer's own review queue (`/lawyer/screening`); lawyer affidavits are vetted by Super
Admin and Paralegal.

The backend runs a small AI model **on the same machine**. No outside AI service is called. It
reads certificates of indigency, and reads lawyer affidavits with a fixed rule check. Both run as
background workers that poll the database. If the model files are missing, the backend logs it and
starts anyway without the workers. The output is only a hint: a person still approves or rejects.

Two status columns are easy to confuse. `processing_state` is the worker's
(`queued`, `running`, `completed`, `failed`); `status` is the human decision
(`pending`, `approved`, `rejected`).

A rejected lawyer may resubmit an affidavit at most **three** times, enforced on the server under
a database advisory lock so two quick resubmissions cannot both pass the cap.

When an application is approved the client gets a pro bono code. Tapping that notification goes
to booking, where they pick a time and the code is applied for them.

<a id="badges"></a>
## 🏅 Account badges

Approved lawyers, Paralegals and Super Admins get a **platform badge**: a database record plus a
generated image. Approved lawyers also get a **Nostr badge**, a Host-signed event published to
relays that anyone can check against the Host's key. Staff badges are never published publicly.
Clients get no badge. Badges are issued by steps that already happen (a lawyer approved, an invite
used, a Super Admin's first sign-in), and a failure never blocks that step. Details:
`docs/badges/lawyer-badge-architecture.md`, and `docs/badges/host-setup.md` for a new Host.

<a id="tickets"></a>
## 🎫 Support tickets and audit log

Problems and ideas are reported from the MoreInLaw mobile app. The web app's floating "Report an
Issue" button was removed. The server still takes a report at `POST /api/tickets` from any
signed-in role, rate-limited, with a title, body, severity and optional logs and screenshot. When
`HOST_OPERATOR_NSEC` is set, each new report is also sent, sealed over Nostr, to the reporter's own
phone, where the app drafts a fix. The request returns immediately; a background outbox worker then
files it as a GitHub issue, retrying with backoff and marking it abandoned after repeated
permanent failures.

There are two destinations: **Maintainer** (the MoreInLaw - Online developers' repository, set once by
`HOST_GITHUB_TOKEN` and `HOST_GITHUB_REPO_URL`) and **Host** (this deployment's own repository, set
from the dashboard, token stored encrypted and unreadable afterwards). The reporter may choose;
otherwise a fixed keyword list picks, defaulting to Maintainer.

Separately, an **audit log** records failed logins, invites, permission changes, GitHub settings
changes and issues filed. Super Admin and Paralegal read it at `GET /api/audit_logs`.

> ⚠️ `audit_logs.category` is a free-text string in Rust but a database `CHECK`. A category missing
> from the constraint silently drops the event. When widening it, write the full union of every
> category any branch emits, in the migration and in `dump.sql`.

<a id="payments"></a>
## ₿ Payments

Consultations are paid in Bitcoin through the paywall service on port 8084, using BTCPay Server.

- **Lightning**: the client pays an invoice covering the lawyer's fee plus a platform fee, and the
  platform node forwards the lawyer's share to their Lightning address.
- **On-chain**: the same shape. Make an address, wait for payment, forward the lawyer's share.

Failed forwards retry up to five times before someone must step in. Background jobs sweep every 60
seconds for payments received but not forwarded, and a payment is claimed in the database before
it is sent, so two workers racing cannot pay twice. Payments are **off by default**
(`PAYMENTS_ENABLED` for the paywall, `VITE_PAYMENTS_ENABLED` for the frontend); until enabled, a
pro bono code is the only route to a booking. Setup: `docs/payments/PAYWALL_SETUP.md` and
`docs/payments/PAYWALL_CONTEXT.md`.

<a id="security"></a>
## 🔒 Security

**Signing in** uses the keypair challenge above, with an `nsec` or a browser extension such as
nos2x. All signing happens in the browser; the server never receives a private key.

| Token | Lifetime | Kept in | Used for |
|---|---|---|---|
| Access | 5 minutes | `Authorization: Bearer` header | Every protected endpoint |
| Refresh | 30 days | HTTP-only cookie | Getting a new access token |

When an access token expires the browser calls `/refresh`. The server checks the refresh token
against the database, issues a new access token and **replaces the refresh token**. Each refresh
token works once, so a stolen one is useful only until the real user refreshes, and reuse is
detectable. Refresh tokens are stored server-side, so sessions can be revoked.

Frontend route guards are only a hint; the real boundary is always the backend guard.

<a id="file-tree"></a>
## 🌳 File tree

```text
webrtc/
├── src/
│   ├── main.tsx, App.tsx            # entry and routing
│   ├── config/api.ts                # reads VITE_* settings
│   └── components/
│       ├── Routes/                  # router and route guards
│       ├── SessionPage.tsx          # a session: document, video, chat
│       ├── Video/  Quill/  Chat/    # video, shared editor, in-session chat
│       ├── Calendar/                # shared calendar component
│       ├── Admin/                   # lawyer-side pages, incl. Counsel (referrals)
│       ├── Client/                  # client home, lawyer list, booking
│       ├── SuperAdmin/              # the shared staff dashboard
│       ├── Screening/               # legal-aid and affidavit review
│       ├── Badge/  ProfileSettings/  Landing/  Organizations/
│       ├── States/                  # Zustand stores
│       └── Utils/                   # API client, Nostr and MLS helpers
├── src-rust/                        # Rust workspace: API (src/) and paywall/
├── mls-wasm/                        # private-chat crate, built to WebAssembly
├── db/dump.sql                      # full schema loaded by Docker and CI
├── docs/                            # grouped by area (see Links)
├── postman/                         # API tests, one collection per endpoint group
├── scripts/                         # setup-docker.sh, check-migrations.sh, deploy scripts
├── docker-compose.yaml              # database, backend, test runner
├── docker-compose.deploy.yaml       # the deployed stack, incl. coturn and Caddy
└── Dockerfile.backend
```

<a id="glossary"></a>
## 📖 Glossary

| Term | Meaning |
|---|---|
| **BTCPay** | The self-hosted Bitcoin payment server the paywall uses |
| **Certificate of indigency** | A document proving a client cannot afford a lawyer; the basis for free help |
| **coturn** | Our relay server for video when two browsers cannot reach each other directly |
| **Host** | The Super Admin account (role `host`): the person who runs a deployment. An account that signs in with its own key, not the organisation, the server or a key |
| **Maintainer** | The one deployment that keeps the registry of MoreInLaw organizations and signs the directory entries (kind 30778) that list them. It is identified by the maintainer key, `AUTODRAFTER_SECRET`, whose npub the MoreInLaw app pins at build time |
| **MLS** | Messaging Layer Security: group-chat encryption where only the participants hold keys |
| **npub / nsec** | A Nostr public key (shareable) and private key (never leaves the device) |
| **Operator key** | `HOST_OPERATOR_NSEC`: the signing key of a deployment, held in its server's `.env` and never typed in. It signs lawyer badges, the roster and the deployment's registration for the directory (kind 30779). It is not the Host's login key. See [Host login account vs `HOST_OPERATOR_NSEC`](docs/badges/host-setup.md#host-login-account-vs-host_operator_nsec) |
| **Organization** | A law firm or legal-aid group listed in MoreInLaw, with its own deployment and site. Its Host is the account that runs that deployment |
| **Outbox** | A database table a background worker drains, so a slow service never blocks a request |
| **Persona** | A staff role in the shared dashboard: Host (earlier called Super Admin; the two names mean the same account) and Paralegal |
| **Pro bono code** | A code a client gets on approval that waives the consultation fee |
| **Relay** | A Nostr server that stores and forwards signed events |
| **Yjs / CRDT** | The library that merges simultaneous edits to a shared document without conflicts |

<a id="history"></a>
## 📜 Version history

### Unreleased

- **Referrals**: a lawyer can pass a booked matter to another approved lawyer, who accepts or
  declines.
- **Pro bono booking in one step**: tap the notification, pick a time, and the code is applied.
- **Staff dashboard rebuilt** to the design reference, and usable on a phone.
- **One review queue** for lawyer applications, with the application readable beside the decision.
- **Chat attachments**: encrypted, stored on a Blossom server, with a job that retires and later
  erases unused ones.
- **Notifications**: a real table replaced page-by-page polling.
- **Badge requests**: lawyers approved before badges existed can request one.
- **Calendar and task assignment**: Super Admin assigns tasks to Paralegals; edit rights enforced
  per entry on the server.
- **Tickets to two repositories**: Maintainer or Host.
- **Account switch-off and deletion**, extended from lawyers to Paralegals.
- **Badges**: platform badges plus a signed Nostr badge for lawyers.
- **Tab permissions became a real permission check**, with a fixed ceiling and lockout protection.
- **Support tickets and audit log**: reports now come from the MoreInLaw mobile app, plus a structured trail of security events.
- **Local AI screening** for certificates and affidavits, a person still deciding.
- **Private chat moved to MLS**, replacing an earlier Nostr direct-message design.
- **Payments**: retry loop for Lightning payments received but not forwarded.
- **Lawyer sign-up** checks Philippine bar credentials against the IBP listing.

<a id="license"></a>
## 📄 License

See [License](../README.md#license) in the root README.

<a id="links"></a>
## 🔗 Links

- [`docs/COMPLETE_SETUP_GUIDE.md`](docs/COMPLETE_SETUP_GUIDE.md), [`docs/RUN_GUIDE.md`](docs/RUN_GUIDE.md): longer setup walkthroughs
- [`docs/auth/`](docs/auth/unified-login.md): unified login
- [`docs/chat/mls-chat-architecture.md`](docs/chat/mls-chat-architecture.md): private chat design
- [`docs/chat-attachments/`](docs/chat-attachments/chat-attachments-epic.md): encrypted chat files
- [`docs/badges/`](docs/badges/lawyer-badge-architecture.md): badge design and Host setup
- [`docs/nostr/`](docs/nostr/nostr-explainer.md): Nostr explainer and the kinds we use
- [`docs/payments/`](docs/payments/PAYMENT-SYSTEM.md): payment system and wallets
- [`docs/screening/`](docs/screening/INDIGENCY_SCREENING.md): certificate and affidavit screening
- [`docs/networking/`](docs/networking/video-connection-diagnostics.md): video diagnostics, GCP deploy
- [`docs/video/`](docs/video/CAMERA_MIC_CLEANUP.md): camera and microphone cleanup
- [`docs/calendar/`](docs/calendar/lawyer-schedule-tab-cleanup.md): calendar notes
- [`docs/storage/`](docs/storage/mil-online-storage-architecture.md): file storage
- [`docs/compliance/`](docs/compliance/README.md): retention, breach response, data requests
- [`docs/vd-chunk/`](docs/vd-chunk/chunk-sync-runbook.md): the MoreInLaw - Offline chunk sync
- [`docs/historical_docs/`](docs/historical_docs/README.md): superseded docs, kept for history
- [`postman/README.md`](postman/README.md): API testing standards
- [`scripts/README.md`](scripts/README.md): first-time test setup
- [Nostr](https://nostr.com), [Tauri-based phone app: MoreInLaw - Offline](https://github.com/main-dev-gh/MIL-Offline)

<p align="right">(<a href="#readme-top">back to top</a>)</p>
