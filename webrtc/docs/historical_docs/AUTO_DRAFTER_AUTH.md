> **Note:** This document predates several major architecture changes (paralegal
> role, MLS/Marmot chat, Host Dashboard tab-permissions matrix, GitHub-issue
> ticketing, and the badge kind correction to 30777). Treat as historical
> design reference only — see the repo-root `CLAUDE.md` for current
> architecture.

# MoreInLaw - Online — Authentication Implementation Reference

This document is a precise implementation reference for the authentication
system in MoreInLaw - Online, written for MoreInLaw - Offline mobile development.
It is derived directly from the source code — treat it as ground truth.

Source files:
- `webrtc/src-rust/src/components/authentication/global_auth.rs`
- `webrtc/src-rust/src/components/authentication/lawyer_auth.rs`
- `webrtc/src-rust/src/components/authentication/client_auth.rs`
- `webrtc/src-rust/src/components/structs/auth.rs`
- `webrtc/src/components/Admin/Auth/login.tsx`
- `webrtc/src/components/Client/Auth/CLogin.tsx`

---

## 1. JWT Claims Structure

All tokens (access and refresh) use this payload:

```rust
pub struct Claims {
    pub sub:        String,         // npub of the user (e.g. "npub1abc...")
    pub user_id:    i32,            // DB integer ID from users.id
    pub role:       String,         // "lawyer" | "client" | "super_admin"
    pub token_type: String,         // "access" | "refresh"
    pub jti:        Option<String>, // UUID v4, present on refresh tokens only
    pub exp:        usize,          // Unix timestamp
}
```

Algorithm: HS256. Secret: `JWT_SECRET` env var.

Token lifetimes:
- Access token: **1 hour**
- Refresh token: **30 days** (JTI stored in DB table `refresh_tokens`)

---

## 2. Challenge Mechanism

Challenges are stored in a **server-side in-memory HashMap** (not a DB).
They are keyed by npub and have no TTL — they expire only when used or
when the server restarts.

```
GET /api/login/challenge?npub=<npub>

Response 200:
{ "challenge": "<32-char alphanumeric random string>" }
```

Source: `global_auth.rs` → `get_challenge()`

The challenge is consumed (removed from store) on the first verify call.
A second verify attempt with the same npub will fail with `CHALLENGE_NOT_FOUND`.

---

## 3. Signature Verification — NIP-01 Schnorr

MoreInLaw - Online verifies using the full NIP-01 event serialization, not a bare
challenge signature. The client must build a proper Nostr event struct.

**What the backend verifies** (`global_auth.rs` → `verify_signature()`):

1. Serialize the event as NIP-01:
   ```json
   [0, "<pubkey_hex>", <created_at>, <kind>, <tags>, "<content>"]
   ```
   This is a JSON array stringified with no whitespace.

2. SHA256 hash the serialized bytes.

3. Decode `event.pubkey` from **hex** (NOT npub — this is a critical detail).
   The `pubkey` field in the event struct must be the raw 32-byte hex-encoded
   public key, not the bech32 npub.

4. Verify the Schnorr signature (`sig_hex`) against the hash using secp256k1.

**The event struct sent to the backend:**
```json
{
  "kind":       42069,
  "created_at": 1700000000,
  "tags":       [],
  "content":    "<the challenge string>",
  "pubkey":     "<64-char hex public key>"
}
```

The `content` field must equal the challenge string exactly.

---

## 4. Lawyer Login

### Endpoint
```
POST /api/login/verify_lawyer
Content-Type: application/json

{
  "npub":      "<bech32 npub>",
  "signature": "<hex Schnorr signature>",
  "event":     { <NostrEventPayload — see section 3> }
}
```

### Event kind for lawyer login: **42069**

### How the web frontend builds and signs the event (from `login.tsx`):
```typescript
// Step 1: fetch challenge
const challengeResp = await api.get(`/api/login/challenge?npub=${npub}`);
const challenge = challengeResp.data.challenge;

// Step 2: build unsigned event
const unsignedEvent = {
  kind: 42069,
  created_at: Math.floor(Date.now() / 1000),
  tags: [],
  content: challenge,
  pubkey: pubkeyHex,  // hex, not npub
};

// Step 3: sign (manual nsec path using nostr-tools + @noble/curves)
const eventId = getEventHash(unsignedEvent);         // SHA256 of NIP-01 serialization
const eventIdBytes = hexToBytes(eventId);
const signatureBytes = schnorr.sign(eventIdBytes, privKeyHex);
const signatureHex = bytesToHex(signatureBytes);
const signedEvent = { ...unsignedEvent, id: eventId, sig: signatureHex };

// Step 4: send
await api.post('/api/login/verify_lawyer', {
  npub: npub,              // bech32
  signature: signatureHex,
  event: signedEvent,
});
```

For NIP-07 browser extension path, `window.nostr.signEvent(unsignedEvent)`
returns the signed event directly.

### Response variants

**200 — needs_verification** (user exists but has not submitted affidavit yet):
```json
{
  "status":      "needs_verification",
  "message":     "Lawyer verification required",
  "redirect_to": "/admin/verification",
  "npub":        "<npub>",
  "token":       "<access JWT>"
}
```

**200 — pending_approval** (affidavit submitted, waiting for Super Admin):
```json
{
  "status":  "pending_approval",
  "message": "Your account is pending Super Admin approval.",
  "npub":    "<npub>",
  "token":   "<access JWT>"
}
```

**200 — rejected**:
```json
{
  "status":   "rejected",
  "message":  "Your application was rejected.",
  "feedback": "<rejection reason or null>",
  "npub":     "<npub>",
  "token":    "<access JWT>"
}
```

**200 — ok** (fully approved lawyer, proceed to dashboard):
```json
{
  "status":  "ok",
  "message": "Lawyer login successful",
  "npub":    "<npub>",
  "token":   "<access JWT>"
}
```

All 200 responses also set these HTTP cookies:
- `access_token` — http-only, secure, SameSite=None, 1h
- `refresh_token_lawyer` — http-only, secure, SameSite=None, 30d

**401 — authentication failures:**
```json
{ "error": "No challenge found or expired", "code": "CHALLENGE_NOT_FOUND" }
{ "error": "Challenge mismatch",            "code": "CHALLENGE_MISMATCH" }
{ "error": "Invalid signature",             "code": "INVALID_SIGNATURE" }
```

---

## 5. Client Login

### Endpoint
```
POST /api/login/verify
Content-Type: application/json

{
  "npub":      "<bech32 npub>",
  "signature": "<hex Schnorr signature>",
  "event":     { <NostrEventPayload> }
}
```

### Event kind for client login: **22242**

Everything else is identical to lawyer login (same challenge fetch, same
NIP-01 signing). Only the event kind and endpoint differ.

### Auto-registration

If the npub is not found in the DB, the backend **auto-creates** the user:
```sql
INSERT INTO users (npub, is_lawyer, approval_status)
VALUES ($1, false, 'approved')
```
Clients are immediately approved. No separate registration step is needed —
first login = implicit registration.

### Response (always 200 on success):
```json
{
  "message": "Login Successful",
  "npub":    "<npub>",
  "token":   "<access JWT>"
}
```

Sets cookie: `refresh_token_client` — http-only, secure, SameSite=None, 30d

---

## 6. Client Registration (Web Flow — Reference Only)

MoreInLaw - Offline does not need to replicate this because client
auto-registration happens on first login (section 5 above).

Web flow (`CSignup.tsx` → `CGenerateKey.tsx`):
1. `generateSecretKey()` → raw 32-byte private key
2. `getPublicKey(privateKey)` → derive hex public key
3. `nip19.nsecEncode(privateKey)` → bech32 nsec
4. `nip19.npubEncode(publicKey)` → bech32 npub
5. `POST /api/signup` with `{ npub, is_lawyer: false }`
6. `publishMetadata(nsec, name, profilePicUrl, bannerUrl)` → publishes kind 0 to Nostr relays

The nsec is shown once to the user and never stored on the server.

---

## 7. Lawyer Registration (Web Multi-Step Flow — Reference Only)

MoreInLaw - Offline assumes lawyers complete registration through the MoreInLaw - Online
web app before using MoreInLaw - Offline. The registration is a 5-step wizard.

**Entry points:**
- New lawyer (no key yet): `/admin/signup` → starts at Step 1
- Returning lawyer after `needs_verification` response: `/admin/signup?npub=<npub>` → starts at Step 2

**Steps:**

| Step | File | Purpose |
|---|---|---|
| 1 | `credsVerification.tsx` | Enter name and credentials |
| 2 | `affidavitGeneration.tsx` | Submit affidavit of lawyer — `POST /affidavit_screening/submissions` |
| 3 | `affidavitScreening.tsx` | Wait for AI (Gemma ONNX) screening result |
| 4 | `faceVerification.tsx` | Face/selfie verification |
| 5 | `generateKey.tsx` | Generate Nostr keypair + `POST /api/signup` with `is_lawyer: true` |

After step 5, `POST /api/user_promote` is called with the npub, which:
- Sets `is_lawyer = true` in the DB
- Sets `approval_status = 'pending'`
- Creates a WebRTC room for the lawyer

The lawyer then waits for Super Admin approval. On approval:
- `approval_status` → `'approved'`
- Platform badge generated (JPEG stored as base64 in `lawyer_badges` table)
- NIP-17 DM sent to lawyer's npub via Nostr relay

---

## 8. Token Refresh

### Endpoint
```
POST /api/login/refresh
X-Auth-Context: lawyer      (or "client")
Cookie: refresh_token_lawyer=<refresh JWT>
```

The `X-Auth-Context` header tells the backend which cookie name to read:
- `lawyer` → reads `refresh_token_lawyer` cookie
- `client` → reads `refresh_token_client` cookie

### Response
```json
{ "token": "<new access JWT>" }
```
Also sets a new rotated refresh cookie (same name, new JTI).

### Token rotation
Each refresh call rotates the JTI:
- Old JTI replaced in `refresh_tokens` table
- A replayed old refresh token is rejected with `UNAUTHORIZED`

### ⚠️ MoreInLaw - Offline — cookie handling caveat

MoreInLaw - Online's refresh mechanism uses `Set-Cookie` headers with
`SameSite=None; Secure; HttpOnly`. Native Tauri apps do not have a browser
cookie jar. MoreInLaw - Offline must handle this manually:

1. On login, read the `Set-Cookie` response header and extract the refresh
   token value (e.g. `refresh_token_lawyer=<value>`).
2. Store the value in Tauri's secure storage (Keychain / Keystore — use
   `tauri-plugin-stronghold` or the OS credential store).
3. On token refresh, send the cookie manually:
   ```
   Cookie: refresh_token_lawyer=<stored refresh JWT>
   X-Auth-Context: lawyer
   ```

The backend currently only accepts the refresh token via cookie, not request
body. If manual cookie injection proves difficult in Tauri, the cleanest fix
is to add an optional `refresh_token` body field fallback in
`global_auth.rs → refresh_token()` on the MoreInLaw - Online side.

---

## 9. Registration Endpoint (Shared)

```
POST /api/signup
Content-Type: application/json

{
  "npub":            "<bech32 npub>",
  "is_lawyer":       true | false,
  "submission_id":   <i64 | null>,   // links affidavit submission to the new user row
  "profile_pic_url": "<url | null>"  // optional S3 URL
}
```

Uses `ON CONFLICT (npub) DO UPDATE` — idempotent, safe to call multiple times.
If `is_lawyer: true`, also creates a WebRTC room row for the user.

---

## 10. Nostr Kind 30777 — Badge Signing

```
POST /api/badge
Content-Type: application/json

<NostrEventPayload>

Response 200: same event with kind=30777 and added tags:
  ["verified_by", "<autodrafter_npub>"]
  ["attr", "is_lawyer", "true"]
  ["Domain:", "localhost.test"]
  ["attestation", "autodrafter_signature", "<hex Schnorr sig>"]
```

The attestation signature is a Schnorr sig over the SHA256 hash of the
serialized `CustomMetadata` struct (pubkey + attr tags only).
Signing key: `AUTODRAFTER_SECRET` env var (32-byte secp256k1 hex private key).

> Note: `verify_attribute` exists in `lawyer_auth.rs` but is not currently
> mounted as a route in `main.rs`. If MoreInLaw - Offline needs to verify badge
> attestations locally, it can replicate the same hash + Schnorr verify logic.

---

## 11. Logout

```
POST /api/logout
Authorization: Bearer <access JWT>

Response 200:
{ "message": "Logout successful" }
```

Clears the role-appropriate refresh cookie (`refresh_token_lawyer` or
`refresh_token_client` based on `Claims.role`) and deletes the JTI from
`refresh_tokens`.

---

## 12. Bearer Token Verification

```
GET /api/verify_bearer
Authorization: Bearer <access JWT>

Response 200:
{ "message": "Authorized access", "user_id": "<npub>", "role": "<role>" }

Response 401: plain text — "Missing Authorization bearer token" or "Invalid token"
```

Use this to check whether a stored access token is still valid before making
protected API calls.

---

## 13. Frontend Crypto Libraries (Web Reference)

The MoreInLaw - Online React frontend uses:

```
nostr-tools              generateSecretKey, getPublicKey, nip19 (encode/decode npub/nsec),
                         getEventHash
@noble/curves/secp256k1  schnorr.sign — produces raw Schnorr signature bytes
@noble/hashes/utils      bytesToHex, hexToBytes
```

For MoreInLaw - Offline (Rust), equivalent crates:
- Key generation: `secp256k1` + `rand`
- Schnorr signing: `secp256k1::schnorr`
- bech32 npub/nsec encoding: `nostr` crate (already used in the backend)
- NIP-01 event hash: serialize `[0, pubkey_hex, created_at, kind, tags, content]`
  as compact JSON, then SHA256 via `sha2` crate

The `nostr` crate is already a dependency in `webrtc/src-rust/Cargo.toml` —
the same crate version can be used in MoreInLaw - Offline's Rust layer.

---

## 14. Key Database Tables

```sql
-- Primary user table
users (
    id                 SERIAL PRIMARY KEY,
    npub               TEXT UNIQUE NOT NULL,
    is_lawyer          BOOLEAN NOT NULL DEFAULT FALSE,
    approval_status    TEXT NOT NULL DEFAULT 'approved',  -- 'pending'|'approved'|'rejected'
    is_super_admin     BOOLEAN NOT NULL DEFAULT FALSE,
    rejection_feedback TEXT,
    profile_pic_url    TEXT
)

-- Refresh token store — one row per user, replaced on every refresh call
refresh_tokens (
    user_id    BIGINT PRIMARY KEY,
    token_hash TEXT NOT NULL,   -- JTI UUID string (column named "hash" but stores the UUID directly)
    created_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ
)
```
