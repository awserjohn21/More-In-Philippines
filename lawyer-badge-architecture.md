# MIL - Offline — Lawyer Badge Architecture Plan

> Status: Architectural planning. No implementation yet.
> Confirmed interpretation: 2026-05-29.
> Author: [redacted]

---

## Context

Auto Drafter (web app) has a complete Affidavit of Lawyer pipeline and a Super
Admin human-in-the-loop approval gate. When Super Admin, our paralegals, approves a lawyer
registration, only two things happen today:
1. `approval_status = 'approved'` written to PostgreSQL `users` table.
2. A NIP04 DM is sent to the lawyer's NPub from the React frontend (not the
   Rust backend).

The attorney's confirmed vision adds two new outputs to that approval event:
1. A `lawyer_badges` record written to PostgreSQL (the "Lawyer badge").
2. A generated digital badge card image (.jpg) — name, NPub, approval date,
   issuing authority — stored and retrievable by the lawyer on MIL - Offline.

The word "badge" in this project has always carried a dual meaning:
- **Nostr badge** — a kind 10777 event signed by MIL - Online's key and
  published to Nostr relays. Decentralized, relay-portable, cryptographically
  verifiable by anyone. This is the original badge concept.
- **Platform badge** — the new PostgreSQL record + generated .jpg image.
  Server-authoritative, gated behind JWT, deliverable as a file to the lawyer.

Both layers are part of the full badge architecture. See the dedicated
**Nostr Badge Layer** section below for the relationship, the timing problem
in the current web app, and the MIL - Offline publication sequence.

This document defines the architecture for all outputs and for Vision
Drafter's mobile-side consumption of them.

---

## Critical Correction

Earlier sessions described storage as "GCP Cloud Storage."
**The codebase uses AWS S3 (aws-sdk-s3 v1), not GCP.**

Furthermore, S3 is currently **disabled in production**. All images —
affidavit scan, ID card, selfie, profile photo — are stored as base64 data
URL strings directly in PostgreSQL TEXT columns. The S3 path exists in code
(commented presigned URL generation) but is not active.

The badge image will follow the same pattern as all other images:
- **Base64 data URL stored in PostgreSQL** (now, consistent with current state).
- **S3 key stored in PostgreSQL** (when S3 is re-enabled — same migration path
  as `affidavit_key`, `id_card_key`, `selfie_key`).

No new storage infrastructure is needed.

---

## System Boundary Map

```
┌─────────────────────────────────────┐
│  Auto Drafter Web App               │
│  (React SPA + Actix + PostgreSQL)   │
│                                     │
│  Super Admin Dashboard — STAYS HERE │
│  • Approve / reject lawyer          │
│  • Review affidavit + selfie        │
│                                     │
│  [NEW] On approve:                  │
│  1. Write lawyer_badges row (DB)    │
│  2. Generate badge image (Actix)    │
│  3. Store image in PostgreSQL       │
│                                     │
│  [NEW] Endpoint:                    │
│  GET /api/lawyers/badge             │
│  → returns badge image data         │
└─────────────────┬───────────────────┘
                  │ HTTPS (Actix API, port 6969)
                  │ shared backend — same DB
                  ▼
┌─────────────────────────────────────┐
│  MIL - Offline Mobile App          │
│  (Tauri v2 + Rust + React/TS)       │
│  [NOT YET BUILT]                    │
│                                     │
│  Lawyer registration flow (mobile)  │
│  → affidavit + selfie upload        │
│  → submission → pending state       │
│                                     │
│  [NEW] On login if approved:        │
│  1. Detect approval_status from     │
│     /api/login/verify_lawyer        │
│  2. Fetch badge from                │
│     GET /api/lawyers/badge          │
│  3. Display badge image             │
│  4. Offer save-to-device option     │
└─────────────────────────────────────┘
```

---

## Architectural Decisions

### Decision 1 — Where does badge image generation happen?

**Resolved: Actix backend, synchronously at approval time.**

Rationale:
- The `image` crate (v0.24) is already in `Cargo.toml`. No new dependency for
  basic image operations.
- Server-side generation means the platform holds an authoritative copy of the
  issued credential independent of whether the lawyer's device is online.
- Synchronous in the `approve_lawyer()` handler is acceptable — image
  compositing is fast (< 100ms for a simple card), and approval is not a
  high-frequency operation.
- MIL - Offline does not need its own image generation capability. It only
  fetches and displays.

Alternative considered and rejected: mobile-side rendering from structured
data. This would mean no server-side image record, no authoritative copy,
and requires building image compositing into Tauri before the app exists.

---

### Decision 2 — Where is the badge image stored?

**Resolved: PostgreSQL TEXT column (base64 data URL), same as all other
images today.**

Rationale:
- Consistent with `profile_pic_url`, `affidavit_key`, `id_card_key`,
  `selfie_key` — all stored as base64 in PostgreSQL currently.
- When S3 is re-enabled, the migration path is identical: replace base64
  with an S3 key in the same column.
- No new infrastructure needed.

Badge image stored in the new `lawyer_badges` table (see schema below).
NOT added as a column on `users` — the badge is a separate issued credential,
not a user attribute.

---

### Decision 3 — How does MIL - Offline detect approval?

**Resolved: Passive detection on login. Same mechanism as the web app.**

The existing `/api/login/verify_lawyer` endpoint already returns the
approval status. The web app login (`login.tsx`) already branches on
`"pending_approval"` vs approved state. MIL - Offline uses the same
endpoint and the same branch logic.

No new polling, no push notification, no WebSocket needed for the initial
implementation. The Nostr DM sent by the web app frontend on approval still
reaches the lawyer as an additional out-of-band notification if the lawyer
runs a Nostr client.

Flow on MIL - Offline mobile login:
1. Lawyer enters nsec → signs challenge → `POST /api/login/verify_lawyer`
2. Response: `status = "approved"` → JWT issued
3. App calls `GET /api/lawyers/badge` (authenticated)
4. Badge screen displayed with download option

---

### Decision 4 — Badge record schema

**New table: `lawyer_badges`**

```sql
CREATE TABLE lawyer_badges (
    id          SERIAL PRIMARY KEY,
    npub        VARCHAR(64)  NOT NULL UNIQUE REFERENCES users(npub),
    issued_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    badge_image TEXT         NOT NULL,  -- base64 data URL (or S3 key when enabled)
    submission_id INTEGER    REFERENCES affidavit_screening_submissions(id),
    badge_version SMALLINT   NOT NULL DEFAULT 1
);
```

Notes:
- `npub` as the FK (not `users.id`) keeps it consistent with how other
  tables (e.g., `affidavit_screening_submissions`) reference lawyers.
- `submission_id` links the badge to the specific approved submission for
  audit trail.
- `badge_version` allows future badge design updates without invalidating
  existing records.
- UNIQUE on `npub` — one active badge per lawyer. Re-approval overwrites
  the existing row (upsert) or the old row is retained for audit if the
  schema grows a `revoked_at` column later.

---

## What Gets Built

### 1. Database Migration: `004_lawyer_badges.sql`

New file at `webrtc/db/004_lawyer_badges.sql`.

```sql
CREATE TABLE IF NOT EXISTS lawyer_badges (
    id            SERIAL PRIMARY KEY,
    npub          VARCHAR(64) NOT NULL UNIQUE,
    issued_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    badge_image   TEXT        NOT NULL,
    submission_id INTEGER,
    badge_version SMALLINT    NOT NULL DEFAULT 1,
    FOREIGN KEY (npub) REFERENCES users(npub) ON DELETE CASCADE,
    FOREIGN KEY (submission_id)
        REFERENCES affidavit_screening_submissions(id) ON DELETE SET NULL
);
```

---

### 2. Actix Backend — Extend `approve_lawyer()`

**File:** `webrtc/src-rust/src/components/api/lawyer_onboarding.rs`

The `approve_lawyer()` function currently does one DB write. After the change
it does three things in sequence (not a transaction — if image gen fails, the
approval still stands; the badge can be regenerated):

```
1. UPDATE users SET approval_status='approved', reviewed_at=NOW()
   WHERE npub = {npub}                                [existing]

2. generate_badge_image(lawyer_name, npub, issued_at)
   → returns Vec<u8> (JPEG bytes)                    [new]
   → base64-encode → "data:image/jpeg;base64,..."

3. INSERT INTO lawyer_badges
   (npub, badge_image, submission_id, badge_version)
   VALUES ({npub}, {base64_image}, {submission_id}, 1)
   ON CONFLICT (npub) DO UPDATE
   SET badge_image = EXCLUDED.badge_image,
       issued_at   = NOW(),
       badge_version = lawyer_badges.badge_version + 1
                                                     [new]
```

The lawyer's `full_name`, `country`, and active `submission_id` are needed
for badge generation. The approval endpoint already receives the `npub`. A
prior SELECT on the `users` + `affidavit_screening_submissions` tables
provides the rest. (The Super Admin detail endpoint already does this JOIN
for `LawyerReviewDetail.tsx` — reuse that query.)

---

### 3. New Actix Function — `generate_badge_image()`

**Location:** New function in `lawyer_onboarding.rs` or a new module
`webrtc/src-rust/src/components/services/badge_generator.rs`.

**Inputs:** `full_name: &str`, `npub: &str`, `issued_at: DateTime<Utc>`

**Output:** `Vec<u8>` (JPEG bytes)

**Badge card content:**
- Background: solid color rectangle (e.g., dark blue — Salen Galaw brand)
- Text rows (rendered via font crate):
  - "VERIFIED LAWYER" (header label)
  - Lawyer's full name
  - NPub (abbreviated: first 12 + "..." + last 6 chars for readability)
  - "Issued: {YYYY-MM-DD}"
  - "MIL - Online · Salen Galaw Law"
- Optional: a simple border or logo mark

**Crates needed (additions to `Cargo.toml`):**
- `imageproc` — drawing primitives (rectangles, lines, text)
- `ab_glyph` — TrueType/OpenType font rendering for text-on-image
- A bundled font file (`.ttf`) embedded with `include_bytes!()` — no
  filesystem dependency at runtime

Note: `bardecoder` (QR reading) is already in Cargo.toml. If a QR code
encoding the NPub is desired on the badge, `qrcode` crate generates the
bitmap and `imageproc` composites it. This is optional and can be added later.

---

### 4. New Actix Endpoint — `GET /api/lawyers/badge`

**Location:** New handler in `lawyer_onboarding.rs` or a new
`webrtc/src-rust/src/components/api/badge.rs`.

**Auth:** JWT required, role = `"lawyer"`.

**Logic:**
```
SELECT badge_image, issued_at, badge_version
FROM lawyer_badges
WHERE npub = {claims.npub}
```

**Response (200):**
```json
{
  "badge_image": "data:image/jpeg;base64,...",
  "issued_at":   "2026-05-29T10:00:00Z",
  "badge_version": 1
}
```

**Response (404):** badge not yet issued (approval pending, or badge gen
failed — handled gracefully on the mobile side with a "badge pending" state).

---

### 5. MIL - Offline — Mobile Login + Badge Screen (spec only)

MIL - Offline is not yet built. These are the behavioral requirements for
the mobile app when it is built. They define the Actix API contract that must
be honored.

**Login flow:**
- Same Nostr challenge flow as web app.
- Call `POST /api/login/verify_lawyer`.
- On `status = "approved"`: store JWT, call `GET /api/lawyers/badge`.
- On `status = "pending_approval"`: show waiting screen.
- On `status = "rejected"`: show rejection + feedback.

**Badge screen:**
- Display the badge image returned from `GET /api/lawyers/badge`.
- Offer a "Save to device" button — Tauri v2 `tauri::api::path` + filesystem
  write permission saves the JPEG to the device's Documents or Pictures
  directory.
- If `GET /api/lawyers/badge` returns 404: show "Your badge is being prepared"
  (handles the edge case where badge gen failed at approval time).

**No new API endpoints needed beyond those specified above.**

---

## Nostr Badge Layer — Relationship and Open Architectural Questions

The word "badge" in this project has always meant two things simultaneously:
the PostgreSQL credential record (platform-authoritative) and the Nostr badge
event (decentralized, relay-portable). The architecture above handles the
first. This section handles the second and defines how they relate.

---

### What the Nostr Badge Is Today

**Event kind:** Custom kind **10777** — this is a proprietary, non-standard kind
invented by MIL - Online. It is **not part of any official NIP**.

Verified 2026-05-29 against the official Nostr NIPs repository
(github.com/nostr-protocol/nips) and nostrbook.dev/kinds:
kind 10777 does not appear anywhere in the official kind registry.
The 10000–19999 range is reserved for "replaceable events" (mute lists, relay
metadata, profile badges, etc.), but 10777 is not assigned to any NIP.

**What the official Nostr badge standard actually is — NIP-58:**

| Kind | Purpose | Type |
|------|---------|------|
| 30009 | Badge Definition — issuer creates the badge with name, image, description | Addressable (parameterized replaceable) |
| 8 | Badge Award — issuer grants the badge to specific pubkeys | Immutable |
| 10008 | Profile Badges — recipient curates which badges appear on their profile | Replaceable |
| 30008 | Badge Set — recipient organizes accepted badges into labeled groups | Addressable |

Flow per NIP-58:
1. Issuer (MIL - Online) publishes kind **30009** defining the "Verified Lawyer" badge.
2. Issuer publishes kind **8** awarding the badge to the lawyer's pubkey.
3. Lawyer's client (MIL - Offline) publishes kind **10008** to display the
   awarded badge on their Nostr profile — visible to any NIP-58-compatible client.

**MIL - Online's current kind 10777 vs. NIP-58:**

| | Kind 10777 (current) | NIP-58 (standard) |
|---|---|---|
| Official? | No — custom, proprietary | Yes — standardized |
| Recognized by other Nostr clients? | No | Yes |
| Issuer signs? | Yes, with AUTODRAFTER_SECRET | Yes, issuer publishes kind 30009 + kind 8 |
| Recipient publishes? | Yes (kind 10777 from lawyer's nsec) | Yes (kind 10008 from lawyer's nsec) |
| Verifiable by anyone? | Only if they know AUTODRAFTER_SECRET pubkey | Yes, natively by any NIP-58 client |

**Implication:** Kind 10777 works as a closed-system attestation within MIL - Online
but is invisible and meaningless to the wider Nostr ecosystem. Migrating to NIP-58
would make the Verified Lawyer badge visible and verifiable to any Nostr client —
a significant interoperability gain. This is a future decision, not a blocker.

**Where kind 10777 lives in code:**
- Backend signing: `webrtc/src-rust/src/components/authentication/lawyer_auth.rs`
  → function `sign_lawyer()`. Actix signs the event with `AUTODRAFTER_SECRET`
  (Secp256k1) and returns the signed struct to the frontend.
- Frontend publication: `webrtc/src/components/Admin/Auth/signup/generateKey.tsx`
  → calls `POST /api/badge`, receives signed event, calls `publishBadge(nsec, event)`
  → published to Nostr relays via `SimplePool`.
- Publication utility: `webrtc/src/components/Utils/NostrUtilsMan.ts`
  → `publishBadge()`.

**What the current kind 10777 event contains:**
```
kind: 10777
pubkey: {lawyer hex pubkey}
tags:
  ["verified_by", "npub1q4eg9xkd2mck5wkk90dhwrmw0pqxd503rtqhdak4z9ejjr74sgnsksx0f9"]
  ["attr", "is_lawyer", "true"]
  ["Domain:", "localhost.test"]
  ["attestation", "autodrafter_signature", "{hex_sig}"]
```

**Verification of kind 10777:** Anyone who knows MIL - Online's public key can verify
the attestation signature via `verify_attribute()` in `lawyer_auth.rs` (secp256k1
ECDSA). But no standard Nostr client will understand this event natively.

---

### The Timing Problem

**Current state:** Kind 10777 is published at `generateKey.tsx` — the **last
step of signup**, which is BEFORE Super Admin approval.

This means the event is broadcast with MIL - Online's attestation signature
before any human has reviewed the lawyer's credentials. A lawyer who has not
yet been approved by Super Admin already has a kind 10777 event in the Nostr
relay network claiming `is_lawyer: true` with an MIL - Online attestation.

This is a semantic mismatch between what the event claims and what the
platform's approval gate guarantees.

**For the web app today:** this is the existing behavior. Changing it is a
separate task and is not a blocker for the current implementation plan.

**For MIL - Offline:** this must be resolved before implementing the mobile
registration flow. The mobile app should NOT replicate the early-publication
pattern. The Nostr badge on mobile should be published post-approval.

---

### Two-Layer Badge Model

```
Layer 1 — Nostr (decentralized, relay-portable)
─────────────────────────────────────────────────
Kind 10777 event
• Signed by AUTODRAFTER_SECRET (Secp256k1)
• Published to Nostr relays by the lawyer's own nsec
• Verifiable by anyone with the MIL - Online public key
• Portable: lives in the Nostr relay network
• Currently: published at signup (before approval) ← timing issue

Layer 2 — Platform (PostgreSQL, server-authoritative)
─────────────────────────────────────────────────────
lawyer_badges table row
• Written to PostgreSQL by Actix on Super Admin approval
• Badge card image generated and stored alongside
• Retrievable via GET /api/lawyers/badge (JWT-authenticated)
• Not public — requires authentication to access
• Timing: correct — issued only after approval ← new
```

These two layers are complementary, not redundant:
- The Nostr layer proves the credential cryptographically, publicly,
  without trusting the MIL - Online server.
- The platform layer is what the MIL - Online ecosystem (MIL - Offline,
  web app, future integrations) uses for gating access and delivering
  the physical badge image.

---

### Nostr Event ID Storage in `lawyer_badges`

The `lawyer_badges` schema should include a `nostr_event_id` column to link
the two layers. This allows:
- The platform to know which Nostr event corresponds to this badge record.
- Future tooling to verify the Nostr badge from within the platform.
- The generated badge card image to embed the event ID (e.g., as a QR code).

**Updated schema (add one column):**

```sql
CREATE TABLE IF NOT EXISTS lawyer_badges (
    id              SERIAL PRIMARY KEY,
    npub            VARCHAR(64) NOT NULL UNIQUE,
    issued_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    badge_image     TEXT        NOT NULL,
    submission_id   INTEGER,
    badge_version   SMALLINT    NOT NULL DEFAULT 1,
    nostr_event_id  VARCHAR(64),            -- kind 10777 event ID (hex), nullable
    FOREIGN KEY (npub) REFERENCES users(npub) ON DELETE CASCADE,
    FOREIGN KEY (submission_id)
        REFERENCES affidavit_screening_submissions(id) ON DELETE SET NULL
);
```

`nostr_event_id` is nullable because the Nostr event is published by the
client (frontend/mobile) after the badge row is created. The column is
populated in a separate call once the client confirms publication.

---

### MIL - Offline — Nostr Badge Publication (post-approval)

When MIL - Offline detects `approval_status = 'approved'` on login, it
should also publish the kind 10777 Nostr badge event — at that point, not at
signup. This corrects the timing problem for the mobile flow.

**Sequence on MIL - Offline (first approved login):**
1. Login → `approved` detected.
2. Call `POST /api/badge` → Actix signs the kind 10777 event (existing
   endpoint, no changes needed).
3. Mobile app publishes signed event to Nostr relays using the lawyer's nsec.
4. Mobile app sends the resulting Nostr event ID to the platform via a new
   `PATCH /api/lawyers/badge/nostr_event_id` endpoint (or included in the
   badge fetch response).
5. Actix stores the event ID in `lawyer_badges.nostr_event_id`.

**For the web app:** the existing flow at `generateKey.tsx` (signup-time
publication) may be corrected in a separate task — move `POST /api/badge` from
generateKey step to the post-approval detection on login. Not a blocker for
the current implementation.

---

### Badge Card Image — Nostr QR Code (optional, later)

The generated badge card image can embed a QR code encoding the lawyer's NPub.
Anyone who scans the QR can look up the kind 10777 event on any Nostr relay
and verify the attestation independently of the MIL - Online platform.

The `bardecoder` crate (QR reading) is already in `Cargo.toml`. Adding the
`qrcode` crate enables QR generation. This is optional for the initial
implementation — it can be added to `generate_badge_image()` in a later pass
without changing the schema or endpoints.

---

## What Does NOT Change

- Super Admin dashboard stays on Auto Drafter web app. Permanent.
- Certificate of Indigency Screening stays on web app. Not ported yet.
- The NIP04 DM sent on approval by `LawyerReviewDetail.tsx` continues
  unchanged — it is an additional notification channel, not replaced.
- The existing kind 10777 publication at `generateKey.tsx` (web signup flow)
  continues unchanged for now — timing correction is a separate task.
- The `verify_lawyer` login endpoint is not modified — MIL - Offline reuses
  it as-is.

---

## Confirmed Design Decisions (2026-05-29)

**Badge visual design:** Use existing MIL-Online/MUI brand colors.
Dark navy/blue background, white text, gold accent. Layout to be defined
as a mockup before implementation begins. Brand palette pulled from the
existing MUI theme in `webrtc/src/theme/`.

**Badge gen failure mode:** Log the error, approval still succeeds.
Badge gen is best-effort. `GET /api/lawyers/badge` returns 404 if badge
is not yet generated. MIL - Offline shows "badge pending" state on 404.
A Super Admin "regenerate badge" action can be added in a later iteration.

## Remaining Open Questions (non-blocking)

**Q1: UPSERT vs. revocation.**
If a lawyer's badge needs to be re-issued (e.g., name correction, re-approval
after a rejection), should the old badge record be overwritten (the UPSERT
in the schema above) or retained with a `revoked_at` timestamp? The current
plan uses UPSERT (simpler). If audit requirements demand full history, add
`revoked_at`. Decide at implementation time.

**Q2: Image dimensions.**
Recommendation: 800×500px JPEG at 85% quality (~100–150 KB before base64
encoding). Confirm or adjust when badge mockup is finalized.

---

## Implementation Sequence (when ready)

1. `004_lawyer_badges.sql` — run migration.
2. Add `imageproc` + `ab_glyph` to `Cargo.toml`.
3. Implement `generate_badge_image()` (pure function, testable in isolation).
4. Extend `approve_lawyer()` with badge gen + DB insert.
5. Add `GET /api/lawyers/badge` endpoint + route registration in `main.rs`.
6. Manual test: approve a lawyer from Super Admin → verify `lawyer_badges`
   row exists → call `GET /api/lawyers/badge` with lawyer's JWT → confirm
   image data is a valid JPEG.
7. MIL - Offline integration: implement login flow + badge screen per spec
   above (deferred to MIL - Offline build phase).
