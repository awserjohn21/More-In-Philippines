> **Note:** This document predates several major architecture changes (paralegal
> role, MLS/Marmot chat, Host Dashboard tab-permissions matrix, GitHub-issue
> ticketing, and the badge kind correction to 30777). Treat as historical
> design reference only — see the repo-root `CLAUDE.md` for current
> architecture.

# MoreInLaw - Online — Backend API Reference for MoreInLaw - Offline

MoreInLaw - Offline is a Tauri v2 + Rust + React/TypeScript mobile/desktop app.
MoreInLaw - Online is its **shared backend** — MoreInLaw - Offline is a client that calls
MoreInLaw - Online's Actix-web API. There is no separate MoreInLaw - Offline server.

The MoreInLaw - Online source lives at `./auto-drafter/` relative to the MoreInLaw - Offline
repo root (when the repos are co-located). When in doubt about API behaviour,
read the actual Rust handler in
`auto-drafter/webrtc/src-rust/src/components/api/`.

For the full authentication implementation (signing flow, JWT details, token
refresh, cookie strategy), see `auth/AUTO_DRAFTER_AUTH.md`.

---

## Server

| Property | Value |
|---|---|
| Local address | `https://192.168.1.144:6969` |
| Protocol | HTTPS (self-signed mkcert cert — accept in Tauri's HTTP client) |
| Backend stack | Actix-web 4 · PostgreSQL (192.168.1.74:5432, db `auto_db`) |
| Source root | `auto-drafter/webrtc/src-rust/` |
| Frontend root | `auto-drafter/webrtc/src/` (React SPA — not relevant to MoreInLaw - Offline) |

For MoreInLaw - Offline Tauri builds, add the server origin to `tauri.conf.json`
`allowlist.http.scope` and configure `reqwest` / `tauri-plugin-http` to accept
the self-signed certificate.

---

## Authentication — Nostr Challenge-Response + JWT

Lawyers and clients authenticate with their Nostr keypair (npub/nsec).
Full implementation details are in `auth/AUTO_DRAFTER_AUTH.md`. Summary:

### Step 1 — Get a challenge
```
GET /api/login/challenge?npub=<npub>
Response: { "challenge": "<32-char alphanumeric string>" }
```

### Step 2 — Sign the challenge
Build a NIP-01 Nostr event with:
- `kind`: `42069` (lawyer) or `22242` (client)
- `content`: the challenge string
- `pubkey`: hex-encoded public key (NOT bech32 npub)
- `tags`: `[]`

Sign the event using secp256k1 Schnorr over the NIP-01 SHA256 hash.

### Step 3 — Verify lawyer login
```
POST /api/login/verify_lawyer
Content-Type: application/json

{
  "npub":      "<bech32 npub>",
  "signature": "<hex Schnorr sig>",
  "event":     { "kind": 42069, "created_at": <unix>, "tags": [], "content": "<challenge>", "pubkey": "<hex>" }
}

Response 200 (approved lawyer):
{ "status": "ok", "message": "Lawyer login successful", "npub": "<npub>", "token": "<JWT>" }

Response 200 (pending approval):
{ "status": "pending_approval", "npub": "<npub>", "token": "<JWT>" }

Response 200 (rejected):
{ "status": "rejected", "feedback": "<reason or null>", "npub": "<npub>", "token": "<JWT>" }

Response 200 (needs web signup):
{ "status": "needs_verification", "npub": "<npub>", "token": "<JWT>" }

Response 401:
{ "error": "Invalid signature", "code": "INVALID_SIGNATURE" }
```

### Step 3 (client) — Verify client login
```
POST /api/login/verify
(same body shape, kind 22242)

Response 200:
{ "message": "Login Successful", "npub": "<npub>", "token": "<JWT>" }
```

Clients are auto-created on first login. No separate registration needed.

---

## JWT Claims

```
sub:        npub (bech32 string)
user_id:    integer DB id
role:       "lawyer" | "client" | "super_admin"
token_type: "access" | "refresh"
jti:        UUID (refresh tokens only)
exp:        Unix timestamp
```

All protected endpoints expect: `Authorization: Bearer <JWT>`

---

## Approval Status Polling

MoreInLaw - Offline polls this while a lawyer is in `pending_approval` state.

```
GET /api/lawyers/approval-status?npub=<npub>
No auth required.

Response 200:
{
  "approval_status":    "pending" | "approved" | "rejected",
  "rejection_feedback": "<string or null>"
}

Response 404 (npub not registered in DB yet):
{ "error": "User not found", "code": "NOT_FOUND" }
```

Source: `auto-drafter/webrtc/src-rust/src/components/api/approval_status.rs`

Poll every 10–30 seconds. Stop on `approved` or `rejected`.
A 404 means the lawyer's key exists locally but the account was never submitted
via the web signup flow — direct them to complete registration on the web app.

---

## Platform Badge

After a lawyer is approved, a platform badge (800×500 JPEG) is generated and
stored in PostgreSQL. MoreInLaw - Offline fetches it to display in the lawyer profile.

```
GET /api/lawyers/badge
Authorization: Bearer <lawyer JWT>

Response 200:
{
  "badge_image":   "<data:image/jpeg;base64,...>",
  "issued_at":     "<ISO 8601 timestamp>",
  "badge_version": 1
}

Response 404:
{ "error": "Badge not yet issued", "code": "NOT_FOUND" }
```

Source: `auto-drafter/webrtc/src-rust/src/components/api/badge.rs`

The `badge_image` value is a data URL — pass directly to an `<img>` src or
decode the base64 payload to display as an image in Tauri.

---

## Token Refresh

```
POST /api/login/refresh
X-Auth-Context: lawyer      (or "client")
Cookie: refresh_token_lawyer=<refresh JWT>

Response 200:
{ "token": "<new access JWT>" }
```

See `auth/AUTO_DRAFTER_AUTH.md` section 8 for the Tauri cookie-handling caveat.

---

## Nostr Badge (kind 30777)

MoreInLaw - Online publishes a proprietary Nostr badge event (kind 30777) on lawyer
approval. MoreInLaw - Offline can subscribe to this kind on the lawyer's npub to
detect approval via Nostr relays.

**Important:** kind 30777 is NOT an official Nostr NIP. It is a custom,
proprietary kind. Official badge standard is NIP-58 (kinds 30008/30009/10008).
Migration is a future decision.

The `POST /api/badge` endpoint signs and publishes this event.

---

## Logout

```
POST /api/logout
Authorization: Bearer <JWT>

Response 200:
{ "message": "Logout successful" }
```

---

## Bearer Token Verification

```
GET /api/verify_bearer
Authorization: Bearer <JWT>

Response 200:
{ "message": "Authorized access", "user_id": "<npub>", "role": "<role>" }
```

---

## Standard Error Shape

All error responses:
```json
{ "error": "<human-readable message>", "code": "<SCREAMING_SNAKE_CASE>" }
```

Common codes:

| Code | Meaning |
|---|---|
| `UNAUTHORIZED` | Missing or invalid JWT / signature |
| `FORBIDDEN` | Wrong role for this endpoint |
| `NOT_FOUND` | Resource does not exist |
| `NOT_APPROVED` | Lawyer exists but not yet approved |
| `CHALLENGE_NOT_FOUND` | Challenge expired or never issued |
| `INVALID_SIGNATURE` | Nostr Schnorr signature failed verification |
| `VALIDATION_ERROR` | Bad request body |
| `DB_ERROR` | Database failure (500) |

---

## CORS

Current allowed origins (in `main.rs`):
- `http(s)://localhost:5173`
- `http(s)://localhost:4173`
- `http(s)://192.168.1.144:5173`
- `http(s)://192.168.1.144:4173`

For MoreInLaw - Offline Tauri: add `tauri://localhost` to the CORS allowed origins
list in `auto-drafter/webrtc/src-rust/src/main.rs` before shipping.

---

## Database Tables MoreInLaw - Offline Cares About

```sql
-- User accounts
public.users (
    id                 SERIAL PRIMARY KEY,
    npub               TEXT UNIQUE NOT NULL,
    is_lawyer          BOOLEAN DEFAULT FALSE,
    approval_status    TEXT,          -- 'pending' | 'approved' | 'rejected'
    rejection_feedback TEXT,
    profile_pic_url    TEXT
)

-- Platform badges (generated on lawyer approval)
public.lawyer_badges (
    id             SERIAL PRIMARY KEY,
    npub           TEXT UNIQUE NOT NULL REFERENCES users(npub),
    issued_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    badge_image    TEXT NOT NULL,     -- base64 data URL JPEG
    badge_version  SMALLINT DEFAULT 1,
    nostr_event_id VARCHAR(64),
    submission_id  BIGINT
)
```

Migration source: `auto-drafter/webrtc/db/004_lawyer_badges.sql`

---

## Key Files to Read in auto-drafter/

| File | What it contains |
|---|---|
| `webrtc/src-rust/src/main.rs` | Complete route table |
| `webrtc/src-rust/src/components/api/approval_status.rs` | Polling endpoint |
| `webrtc/src-rust/src/components/api/badge.rs` | Badge fetch endpoint |
| `webrtc/src-rust/src/components/authentication/lawyer_auth.rs` | Login + approval logic |
| `webrtc/src-rust/src/components/authentication/client_auth.rs` | Client login logic |
| `webrtc/src-rust/src/components/authentication/global_auth.rs` | Challenge, JWT, signature verify |
| `webrtc/src-rust/src/components/api/lawyer_onboarding.rs` | Approve/reject + badge generation trigger |
| `webrtc/src-rust/src/components/services/badge_generator.rs` | JPEG badge generation |
| `webrtc/src-rust/src/components/services/dm_sender.rs` | NIP-17 DM on approval |
| `webrtc/src-rust/src/components/structs/auth.rs` | JWT Claims struct + all auth request types |
| `webrtc/db/` | All SQL migrations in order |
| `MIL-ONLINE-NEXT-ACTIONS.md` | Build order for MoreInLaw - Offline mobile steps |
| `auth/AUTO_DRAFTER_AUTH.md` | Full auth implementation details (this file's companion) |
| `../badges/lawyer-badge-architecture.md` | Two-layer badge architecture rationale |

---

## MoreInLaw - Offline's Responsibility

MoreInLaw - Online handles:
- User/lawyer registration and authentication
- Approval workflow (Super Admin reviews lawyers)
- Badge generation and storage
- NIP-17 DM notification on approval

MoreInLaw - Offline handles:
- Tauri app shell + native UI
- Nostr keypair generation and local secure storage (nsec must never leave device)
- Challenge signing (local, using the stored nsec)
- Polling `GET /api/lawyers/approval-status` until approved
- Fetching and displaying the platform badge
- (Future) Subscribing to Nostr relays for kind 30777 real-time approval detection
