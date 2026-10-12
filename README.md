# MoreInLaw

MoreInLaw is a document and collaboration platform for law firms. Lawyers and clients meet
over video, write documents together in real time, chat, book consultations, and pay by
Bitcoin. Staff use a shared dashboard to approve lawyers and review legal-aid applications.

This repository holds the whole app: the React frontend, the Rust backend, and a separate
Rust service for payments.

## Contents

1. [What it does](#what-it-does)
2. [How the parts fit together](#how-the-parts-fit-together)
3. [Tech stack](#tech-stack)
4. [Roles](#roles)
5. [Identity and profiles (Nostr)](#identity-and-profiles-nostr)
6. [The two kinds of chat](#the-two-kinds-of-chat)
7. [Dashboard tab permissions](#dashboard-tab-permissions)
8. [Calendar and task assignment](#calendar-and-task-assignment)
9. [Referrals](#referrals)
10. [Legal-aid screening](#legal-aid-screening)
11. [Account badges](#account-badges)
12. [Support tickets and audit log](#support-tickets-and-audit-log)
13. [Payments](#payments)
14. [Security](#security)
15. [Setup](#setup)
16. [Tests](#tests)
17. [File tree](#file-tree)
18. [Version history](#version-history)
19. [License](#license)

## What it does

- **Video sessions** — one video call per room, peer to peer.
- **Shared document editing** — a Quill editor that several people can type in at once. Edits
  merge automatically, so no one overwrites anyone else.
- **Two chats** — a sidebar chat during a session, and a private 1:1 chat between a client and
  their lawyer. They have different privacy rules; see [The two kinds of chat](#the-two-kinds-of-chat).
- **Find and book a lawyer** — a public lawyer list, a calendar, and payment by Lightning or
  on-chain Bitcoin.
- **Staff dashboard** — Super Admin and Paralegal share one dashboard. A settings table decides
  which tabs each role may open.
- **Legal-aid screening** — clients apply for free (pro bono) help; a lawyer or paralegal
  reviews the application. A local AI model helps, but a person always decides.
- **Referrals** — a lawyer can pass a matter to another lawyer, who accepts or declines.
- **Support tickets** — anyone signed in can report a problem. Each report is filed as a GitHub
  issue.
- **Login without passwords** — users sign in with a keypair (see
  [Identity and profiles](#identity-and-profiles-nostr)).

## How the parts fit together

Four processes run during development. Keeping them separate makes it clear which one broke.

| Process | Port | Job | If it stops |
|---|---|---|---|
| Vite (frontend) | 5173 | Serves the React app | Nothing loads |
| Yjs server | 1234 | Syncs shared documents | Editing stops; video and chat keep working |
| PeerJS server | 9000 | Introduces video peers to each other | New calls can't start; existing ones may continue |
| Rust backend | 6969 | API, database, login | API calls fail |

The payment service (paywall, port 8084) is a separate Rust program, needed for pro bono codes
and payments.

`npm run dev` starts all five: the four above and the paywall. Or start them one at a time with
`npm run frontend`, `npm run yjs`, `npm run peerjs`, `npm run backend` and `npm run paywall`.

## Tech stack

**Frontend**

| Area | Choice |
|---|---|
| Framework | React 18, TypeScript |
| Build | Vite 8 |
| Routing | React Router 7 |
| Shared state | Zustand |
| Components | Material UI 9, React Bootstrap 2 |
| Calendar | `@event-calendar/core` |
| Icons | Font Awesome, React Icons, Lucide |
| Dates | date-fns, Moment |

**Real-time**

| Area | Choice |
|---|---|
| Video | PeerJS (mesh, signaling) |
| Editor | Quill 2, y-quill |
| Document sync | Yjs, y-websocket, and `yjs-server.cjs` |

**Backend**

| Area | Choice |
|---|---|
| API | Rust, Actix Web (`webrtc/src-rust/`) |
| Database | PostgreSQL 16 |
| Payments | Rust service in `webrtc/src-rust/paywall/`, BTCPay Server |
| HTTP client | Axios |

**Other**

| Area | Choice |
|---|---|
| Keypair identity | nostr-tools, `@nostr-dev-kit/ndk`, `@noble/secp256k1` |
| Private chat | `mls-wasm` — a Rust crate built to WebAssembly, on `mdk-core` and OpenMLS |
| Local AI | ONNX Runtime with a quantized Gemma-4-E2B-IT model |
| Face check | face-api.js, react-camera-pro |
| Files | jspdf, quill-to-word, dompurify |
| Tests | Jest, Postman/Newman in Docker |
| Lint | ESLint |

## Roles

There are four roles. Two of them are staff and share one dashboard.

| Role | How the account is made | Main tasks |
|---|---|---|
| Client | Signs up | Books lawyers, applies for free legal help |
| Lawyer | Signs up, or a client upgrades | Takes cases, edits documents, reviews applications sent to them |
| Super Admin | Added straight to the database | Approves lawyers, manages staff accounts, sets tab permissions, reads the audit log |
| Paralegal | Invited by a Super Admin | Reviews lawyer applications and legal-aid applications across the whole firm |

Staff accounts are invite-only. A Super Admin makes an invite link, the new hire opens it, their
keypair is generated in their own browser, and they land signed in. Links expire (one week by
default) and can be cancelled.

Accounts can be **switched off** (login blocked, data kept) or **deleted** outright. These are
separate actions.

A lawyer who signs up is not approved yet. Holding a lawyer account is not the same as being
approved, so every sensitive endpoint checks approval against the database rather than trusting
the sign-in token.

## Identity and profiles (Nostr)

MIL - Online uses [Nostr](https://nostr.com) for two things: proving who someone is, and storing
lawyer profiles.

**Signing in.** Every user has a keypair: a public key (`npub`) and a private key (`nsec`). The
private key never leaves the user's device. To sign in:

1. The server sends a random string.
2. The browser signs that string with the private key.
3. The server checks the signature against the public key.

A valid signature proves the user holds the key. There is no password to store or leak.

**Lawyer profiles.** A lawyer's name, picture, bio, and office address are published to public
Nostr relays, not kept in our database. We store only the lawyer's public key and whether they
are approved. This means lawyers own their own profile data.

One thing to watch: the relays we publish to and the relays we read from must overlap. Even a
trailing slash makes them different (`wss://nos.lol/` is not `wss://nos.lol`). A mismatch shows
up as a profile that saves successfully but looks unchanged after a refresh.

## The two kinds of chat

These are easy to confuse and have different privacy rules.

| | In-session chat | Private 1:1 chat |
|---|---|---|
| Where | The sidebar during a video or document session | Between a client and their lawyer, any time |
| Can the server read it? | **Yes** — kept encrypted on disk, but the server holds the key, for audit and compliance | **No** — encrypted end to end |
| How | Stored in our database | MLS (Messaging Layer Security) sent over Nostr relays |

For the private chat, the backend records only *that* two people have a conversation, never what
was said. Relays carry sealed blobs they cannot read.

The encryption code lives in `webrtc/mls-wasm`, a Rust crate that is **not** part of the
`src-rust` workspace. Rebuild it whenever `mls-wasm/src/**` changes:

```sh
npm run build:mls                # also runs as part of `npm run build`
cd mls-wasm && cargo test        # its own tests; `cargo test` in src-rust does not cover it
npm run verify:mls-relay         # sends a real message through live relays
```

Known gaps: keys in the browser's local storage are not encrypted at rest, and one account
cannot use two devices or tabs at once. Design notes: `webrtc/docs/chat/mls-chat-architecture.md`.

## Dashboard tab permissions

Super Admin and Paralegal share one dashboard shell. A database table
(`persona_tab_permissions`) decides which tabs each role may open, editable at
`/superadmin/permissions`.

This is a real permission check, not just a hidden menu — the backend consults the same table.
Two rules keep it safe:

- It can only take access away, never grant more than the list fixed in code allows.
- Super Admin always keeps every tab it is allowed. This is enforced in code and by a database
  constraint, so nobody can lock themselves out.

## Calendar and task assignment

The dashboard's schedule tab holds three kinds of entries:

- **Unavailable** — a lawyer's blocked-off time. Read-only here.
- **Note** — a personal entry a Paralegal makes for themselves.
- **Task** — work a Super Admin gives to a named Paralegal, with a status of pending, in
  progress, or done. The Paralegal updates it.

The backend enforces who may edit what, not just the screen: a Paralegal may change only their
own notes, and a Super Admin only the tasks they created. Asking for an entry that is not yours
returns the same "not found" as one that does not exist, so the endpoint cannot be used to
discover other people's entries.

## Referrals

A lawyer can refer one of their booked matters to another approved lawyer from the Counsel tab.
The other lawyer sees it in their notifications and either accepts or declines.

For now the fee stays with the referring lawyer and the two of them settle it in chat. Nothing is
paid out automatically.

## Legal-aid screening

Clients can apply for free help by submitting a certificate of indigency. Applications go to one
review queue, where a lawyer or paralegal approves or rejects them.

The backend runs a small AI model **on the same machine** — no outside AI service is called — to
help with two checks:

- Reading certificates of indigency.
- Reading lawyer affidavits, plus a fixed rule check.

Both run as background workers that poll the database. If the model files are missing the backend
logs it and starts anyway, without the workers. The model's output is only a hint; a person still
approves or rejects.

When an application is approved, the client is sent a pro bono code. Tapping that notification
takes them to booking, where they pick a time and the code is applied for them.

## Account badges

Staff and approved lawyers get a **platform badge**: a database record plus a generated image.
Approved lawyers also get a **Nostr badge** — a signed event, published to relays, that anyone can
check against the issuing host's key. Staff badges are never published publicly. Clients do not
get a badge.

Badges are issued as part of steps that already happen: a lawyer being approved, an invite being
used, a Super Admin's first sign-in. If badge creation fails, the underlying action still
succeeds.

Details: `webrtc/docs/badges/lawyer-badge-architecture.md`.

## Support tickets and audit log

Problems and ideas are reported from the MoreInLaw mobile app. The web app's floating "Report an
Issue" button was removed. The server still takes a report at `POST /api/tickets` from any signed-in
role, rate-limited, with a title, body, severity, and optional logs and screenshot. When
`HOST_OPERATOR_NSEC` is set, each new report is also sent, sealed over Nostr, to the reporter's own
phone, where the app drafts a fix.

Every report becomes a GitHub issue in one of two repositories:

- **Maintainer** — the MIL - Online developers' repository. Set once by environment variables,
  the same for every deployment.
- **Host** — this deployment's own repository, for operational problems like the database being
  down. Set from the dashboard; the token is stored encrypted and cannot be read back out.

The reporter may choose. If they don't, the server picks one based on a fixed keyword list and
defaults to Maintainer.

Separately, an audit log records security and admin events: failed logins, invites made and used,
permission changes, GitHub settings changes, and issues filed. Super Admin and Paralegal can read
it at `GET /api/audit_logs`.

## Payments

Consultations are paid in Bitcoin, through a separate Rust service
(`webrtc/src-rust/paywall/`) on port 8084. Two methods:

- **Lightning** — the client pays an invoice covering the lawyer's fee plus a platform fee. The
  platform node then forwards the lawyer's share to their Lightning address. Failed forwards are
  retried up to five times before someone has to step in.
- **On-chain** — the same shape: make an address, wait for payment, forward the lawyer's share,
  retry on failure.

Both use BTCPay Server. Background jobs sweep every 60 seconds for payments that came in but were
not forwarded. A payment is claimed in the database before it is sent, so two workers racing
cannot pay twice.

Setup and schema notes: `webrtc/docs/payments/PAYWALL_SETUP.md` and
`webrtc/docs/payments/PAYWALL_CONTEXT.md`.

## Security

**Signing in** uses the keypair challenge described in
[Identity and profiles](#identity-and-profiles-nostr). Users can type an `nsec` or use a browser
extension such as nos2x. All signing happens in the browser. The server never receives a private
key.

**API access** uses two tokens:

| Token | Lifetime | Where it is kept | Used for |
|---|---|---|---|
| Access | 5 minutes | Sent in the `Authorization: Bearer` header | Every protected endpoint |
| Refresh | 30 days | HTTP-only cookie | Getting a new access token |

When an access token expires, the browser calls `/refresh`. The server checks the refresh token
against the database, issues a new access token, and **replaces the refresh token**. Because each
refresh token works once, a stolen one is only useful until the real user refreshes, and reuse is
detectable. Refresh tokens are stored server-side, so sessions can be revoked.

In short: private keys stay on the device; access tokens are short-lived; refresh tokens rotate
and are checked against the database; and the signed challenge cannot be replayed.

Error responses always use one shape, so the frontend never parses prose:

```json
{ "error": "human-readable message", "code": "MACHINE_CODE", "details": {} }
```

`details` never carries SQL or stack traces. The rules are in
`.github/instructions/error-handling.instructions.md` — read that before changing backend or
frontend error handling.

## Setup

### Prerequisites

- **Node.js** — the version in `webrtc/.nvmrc` (currently v22.22.0). Install with
  `nvm install && nvm use`.
- **Rust** — via [rustup](https://rustup.rs/). The version is pinned by `rust-toolchain.toml`, so
  any `cargo` command in `src-rust/` fetches the right one on its own.
- **Docker** with Compose v2, for the integration tests.
- **mkcert** — for trusted HTTPS on localhost: <https://github.com/FiloSottile/mkcert>
- **OpenSSL**.
- **wasm-pack** — only if you change `mls-wasm/`.

### 1. Clone and enter the app directory

```sh
git clone https://github.com/main-dev-gh/MIL-Online.git
cd MIL-Online/webrtc
```

Almost all work happens in `webrtc/`. The only other top-level folders are `db/migrations/`
(numbered SQL migrations), `docs/`, and `db_backups/`.

### 2. Create your `.env`

```sh
cp .env.example .env
```

`.env.example` lists every setting with notes, and is the list to trust. To get the app running
you must fill in at least:

| Setting | What it is |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string (ask the team) |
| `JWT_SECRET` | Signs sign-in tokens. The backend and the Yjs server must use the same value |
| `AUTODRAFTER_SECRET` | 32-byte hex key |
| `CHAT_ENCRYPTION_KEY` | 32-byte hex key. The backend refuses to start without it |
| `VITE_API_URL`, `VITE_WS_URL_QUILL`, `VITE_WS_URL_PEER` | Where the frontend looks for each service |

Payments, AI screening, GitHub tickets, and S3 uploads each have their own settings. All are
optional — leave them out and those features switch themselves off rather than crashing.

### 3. Make local HTTPS certificates

Run these in `webrtc/`:

```sh
mkcert -install
mkcert -cert-file localhost+2.pem -key-file localhost+2-key.pem localhost 127.0.0.1 ::1
```

Always pass `-cert-file` and `-key-file`. Every service (Vite, Yjs, PeerJS, the backend and the
paywall) looks for exactly `localhost+2.pem` and `localhost+2-key.pem`, but mkcert names its files
after the number of addresses you give it: add one address and it writes `localhost+3.pem`,
which nothing finds. The fixed names keep them right however many addresses you list.

Leave both files in `webrtc/`. The backend and the paywall are started from `src-rust/` and look
in `webrtc/` on their own, so no links are needed. To keep the files elsewhere, set
`TLS_CERT_PATH` and `TLS_KEY_PATH` (backend and paywall) and `SSL_CERT` and `SSL_KEY` (Yjs and
PeerJS). To skip HTTPS entirely, set `USE_HTTPS=false`.

**Testing from a phone on the same network** needs three extra things, because the certificate
above only covers this computer:

1. Add your computer's network address, with the same fixed names:
   `mkcert -cert-file localhost+2.pem -key-file localhost+2-key.pem localhost 127.0.0.1 ::1 192.168.x.x`
2. Install mkcert's root certificate on the phone. Find it with `mkcert -CAROOT`, copy
   `rootCA.pem` across, and trust it in the phone's settings.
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

Keep the Rust toolchain reasonably current, and agree upgrades with the team first.

### 5. Connect to the database

The app needs a PostgreSQL 16 database. Use the team's shared development database — ask a
developer for the host, name, and password — or run your own.

Set it in `.env` as:

```
DATABASE_URL=postgres://<user>:<password>@<host>:5432/<database>
```

Any client works for browsing it (DBeaver, psql, others). Check the database is reachable before
starting the backend.

The full schema is `webrtc/db/dump.sql`. Fresh containers and CI load that file. The shared
development database can lag behind; `db/migrations/SHARED_DB_CATCHUP.md` explains how to catch it
up, including the changes deliberately left out because they would delete real rows.

### 6. Run it

From `webrtc/`, one command starts everything (frontend, Yjs, PeerJS, backend and paywall):

```sh
npm run dev
```

Use either `npm run dev` or separate terminals, never both: `npm run dev` already runs the
backend and the paywall, so an extra `cargo run` fails with port 6969 (or 8084) in use. To watch
the backend's logs on their own, run the pieces separately instead:

```sh
npm run frontend & npm run yjs & npm run peerjs   # terminal 1
npm run backend                                   # terminal 2 (cargo run on 6969)
npm run paywall                                   # terminal 3 (8084, payments and pro bono)
```

If a port is stuck from a previous run, `npm run kill-ports` clears 1234, 5173, 9000, 6969 and
8084.

## Tests

### Run before pushing

CI does not run Jest or ESLint, so run them yourself:

```sh
npx tsc -b        # types must be clean
npm test          # Jest
npm run lint      # ESLint

cd src-rust && cargo fmt --check && cargo clippy && cargo test
```

### Integration tests (Docker)

These start a real database and backend and send real HTTP requests. First time on a machine:

```sh
./scripts/setup-docker.sh
```

That checks Docker is installed and running, and creates `webrtc/.env.test` with throwaway keys.
The file is not in git, so a fresh clone will not have it. Running the script again is safe. It
does **not** install Docker for you. See `webrtc/scripts/README.md`.

Then run every API collection, one after another:

```sh
./postman/run-all.sh
```

Or a single one, which is what one CI job does:

```sh
COLLECTION_FILE=tickets.json docker compose --env-file .env.test up \
  --exit-code-from newman --abort-on-container-exit
```

Collections live in `webrtc/postman/collections/`, one file per group of endpoints. Read
`webrtc/postman/README.md` before adding tests: it covers naming, how tokens are made in a
pre-request script, and how fixtures work.

You can also explore the API by hand in Postman. Import every file from
`webrtc/postman/collections/` and the environment `webrtc/postman/environment.json`, then pick
that environment before sending anything.

### What CI runs

`.github/workflows/ci.yaml` runs on pushes and pull requests to `main`, in four jobs:

| Job | What it does | Fails on |
|---|---|---|
| `build-backend` | Builds the backend Docker image once and caches it for the others | A build error |
| `integration-tests` | One parallel run per collection file, each with its own database | Any failed request |
| `code-quality` | `cargo sqlx prepare`, then `cargo fmt --check`, `cargo clippy`, `cargo test` | `cargo test` only |
| `mls-wasm` | Builds the WebAssembly chat engine and checks it against live relays | A build or check error |

In `code-quality`, formatting and clippy are reported but do not fail the job yet. Only
`cargo test` does.

To run the workflow locally you need [act](https://github.com/nektos/act):

```sh
act push --secret-file webrtc/.env.test
```

### After changing the database

Two things are easy to get wrong.

**Write every schema change twice.** Add a migration in `db/migrations/` for existing databases,
**and** mirror it into `webrtc/db/dump.sql`. Docker and CI load only `dump.sql`, so a migration on
its own never reaches them.

**Migration numbers are shared across branches**, not per branch. Two branches cut from the same
point will pick the same number. Check which numbers other branches have claimed — the table in
`webrtc/docs/Change-Code-docs.md` and GitHub issue #253 — before creating the file.

Then refresh the query cache:

```sh
cd src-rust
cargo sqlx prepare
```

This rewrites `.sqlx/`, which Docker builds rely on because they compile with `SQLX_OFFLINE=true`.
Apply your migration to a real database *before* running it, or the check fails on tables that do
not exist yet.

## File tree

```
MIL-Online/
├── .github/
│   ├── workflows/ci.yaml       # the four CI jobs above
│   └── instructions/           # error-handling rules, PR conventions
├── db/migrations/              # numbered SQL migrations (shared across branches)
└── webrtc/                     # the app
    ├── src/
    │   ├── main.tsx            # entry point
    │   ├── App.tsx             # root component and routing
    │   ├── config/api.ts       # reads VITE_* settings
    │   ├── constants/texts.ts  # long fixed strings
    │   └── components/
    │       ├── Routes/         # router and route guards
    │       ├── SessionPage.tsx # a session: document, video, chat
    │       ├── Video/          # video calls
    │       ├── Quill/          # shared editor
    │       ├── Chat/           # in-session chat, attachments
    │       ├── Calendar/       # shared calendar component
    │       ├── Admin/          # lawyer-side pages, incl. Counsel (referrals)
    │       ├── Client/         # client home, lawyer list, booking
    │       ├── SuperAdmin/     # the shared staff dashboard
    │       ├── Screening/      # legal-aid and affidavit review
    │       ├── Badge/          # badge page
    │       ├── ProfileSettings/
    │       ├── Feed/           # Nostr feed
    │       ├── States/         # Zustand stores
    │       └── Utils/          # API client, Nostr and MLS helpers
    ├── src-rust/               # Rust workspace (2 crates)
    │   ├── src/                # API, login, database
    │   └── paywall/            # payments
    ├── mls-wasm/               # private-chat crate, built to WebAssembly (not in the workspace)
    ├── db/dump.sql             # full schema — the only one Docker and CI load
    ├── docs/                   # grouped by area: auth/, chat/, payments/, badges/, ...
    ├── postman/                # API tests, one collection per endpoint group
    ├── scripts/setup-docker.sh # first-time test setup
    ├── docker-compose.yaml     # database, backend, test runner
    └── Dockerfile.backend
```

## Version history

### Unreleased

- **Referrals** — a lawyer can pass a booked matter to another approved lawyer, who accepts or
  declines. The fee stays with the referring lawyer for now.
- **Pro bono booking in one step** — an approved client taps their notification, picks a time, and
  the code is applied for them. The payment step and the code box never appear.
- **Staff dashboard rebuilt** — every tab rebuilt to the design reference, and made usable on a
  phone.
- **One review queue** — the two separate lawyer review pages became one, and the reviewer can now
  read the application they are deciding on.
- **Chat attachments** — files in the private chat are encrypted and stored on a Blossom server,
  with a background job that retires and later erases unused ones.
- **Notifications** — a real notifications table replaced page-by-page polling.
- **Badge requests** — lawyers approved before badges existed can request one; Super Admin
  approves or rejects it from the dashboard.
- **Calendar and task assignment** — Super Admin assigns tasks to Paralegals with a status;
  Paralegals keep their own notes. Edit rights are enforced per entry on the server.
- **Tickets to two repositories** — reports route to the maintainers' repository or to this
  deployment's own, replacing the single-repository setup.
- **Account switch-off and deletion** — extended from lawyers to Paralegals.
- **Badges** — platform badges for staff and lawyers, plus a signed Nostr badge for lawyers.
- **Tab permissions became a real permission check** — with a fixed ceiling and Super Admin
  lockout protection.
- **Support tickets and audit log** — reports now come from the MoreInLaw mobile app, and a
  structured trail of security events.
- **Local AI screening** — on-device model for certificates and affidavits, with a person still
  deciding.
- **Private chat moved to MLS** — replacing an earlier Nostr direct-message design.
- **Payments** — retry loop for Lightning payments that were received but not forwarded.
- **Lawyer sign-up** — checks Philippine bar credentials against the IBP listing.

## License

No licence has been granted yet: there is no `LICENSE` file, so all rights are reserved. The plan
is to release MoreInLaw under the MIT License. `docs/OPEN_SOURCE_LICENSE_AUDIT.md` lists what has
to be done first.
