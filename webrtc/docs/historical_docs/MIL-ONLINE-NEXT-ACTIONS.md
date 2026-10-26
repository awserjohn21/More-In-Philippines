> **Note:** This document predates several major architecture changes (paralegal
> role, MLS/Marmot chat, Host Dashboard tab-permissions matrix, GitHub-issue
> ticketing, and the badge kind correction to 30777). Treat as historical
> design reference only — see the repo-root `CLAUDE.md` for current
> architecture.

# MoreInLaw - Online — What We Need to Build Next

> For the attorney and the dev team.
> These are the web app tasks that must be completed before we bring down MoreInLaw - Online features to MoreInLaw - Offline and its 
> mobile development can begin. Three problems, three solutions.
>
> Companion document: `../badges/lawyer-badge-architecture.md`
> Date: 2026-05-29

---

## A Note on the Word "Badge"

This project uses the word "badge" to mean two different things. Both are real.
Both are currently part of MoreInLaw - Online. They are not the same thing, and it is
important to keep them distinct before reading the action items below.

---

### The Nostr badge — already in effect

The Nostr badge is **already live** in MoreInLaw - Online today.

When a lawyer completes the last step of the web app signup (generating their
keys), MoreInLaw - Online creates a custom **Nostr kind 30777** event, signs it with
MoreInLaw - Online's private key (`AUTODRAFTER_SECRET`), and publishes it to Nostr
relays. The event contains:

- The lawyer's Nostr public key (NPub)
- An `["attr", "is_lawyer", "true"]` tag
- An `["attestation", "autodrafter_signature", "..."]` tag signed by MoreInLaw - Online

This gives the lawyer a cryptographic credential on the Nostr network. Anyone
who knows MoreInLaw - Online's public key can verify it. It lives in the relay network —
not in our PostgreSQL database.

**One important caveat:** Today this event is published at signup, before Super
Admin has approved the lawyer. This is a known timing issue recorded in
`../badges/lawyer-badge-architecture.md`. It does not break anything, but it means the
badge technically precedes the human review. Fixing this is a future task
and is not blocking any of the current action items.

**What kind 30777 is not:** It is not a standard Nostr badge. The official Nostr
badge standard is NIP-58 (kinds 30009, 8, 10008). Kind 30777 is MoreInLaw - Online's
own proprietary kind — no other Nostr client (Damus, Primal, etc.) will
recognize or display it. Migrating to NIP-58 for full ecosystem interoperability
is a future decision.

---

### The platform badge (new) — what Problem 1 is about

The platform badge does **not exist yet**. It is what Problem 1 below proposes
to build.

This is a PostgreSQL record in a new `lawyer_badges` table, created automatically
when Super Admin approves a lawyer. Alongside the record, the system generates
a **digital badge card image** (.jpg) — a visual credential with the lawyer's
name, NPub, approval date, and the MoreInLaw - Online issuing
authority — and stores it in the database.

The lawyer then retrieves this image on MoreInLaw - Offline mobile and can save it
to their device as a portable proof of verified status.

**How the two badges relate:**

| | Nostr badge (kind 30777) | Platform badge (new) |
| --- | --- | --- |
| Already exists? | Yes — live today | No — to be built |
| Where it lives | Nostr relay network | PostgreSQL (our database) |
| Format | A signed Nostr event | A .jpg image + DB record |
| Verified by | MoreInLaw - Online's ECDSA public key | Super Admin approval action |
| Visible to other Nostr clients? | No (custom kind, non-standard) | No (platform-internal) |
| Retrievable on MoreInLaw - Offline? | Post-approval (planned fix) | Yes — this is its purpose |
| Timing | Currently at signup (before approval) | On Super Admin approval |

Both badges will eventually coexist for every approved lawyer. The Nostr badge
is the cryptographic, relay-portable credential. The platform badge is the
visual, downloadable certificate. They serve different purposes and are
complementary, not redundant.

---

### Why do we need the platform badge if the Nostr badge already exists?

This is the right question to ask. Here is the direct answer.

**The Nostr badge is a cryptographic signal. It is not a credential document.**

Think of the Nostr badge as a digital fingerprint — it proves that a specific
Nostr identity is associated with MoreInLaw - Online's signature. But it has no visual
form. It cannot be printed. It cannot be shown to a client. It is not on
letterhead. It does not carry the firm's name. No one outside of a Nostr relay
network can read it or understand it.

More importantly: the Nostr badge today is published at the moment the lawyer
creates their keys — before any human has reviewed their credentials. It is
published before you have seen their affidavit, before you have approved them,
before any paralegal has made a decision. It predates the human review entirely.

**The platform badge is the firm's official record of approval.**

It is issued only after you (Super Admin / paralegal) have reviewed the lawyer's
affidavit and clicked approve. It carries the approval date, the issuing
authority (MoreInLaw - Online), and the lawyer's verified identity.
It is a .jpg file the lawyer can save to their phone, attach to a message,
show to a client, or use as proof that they are registered and verified on
this platform.

It answers a question the Nostr badge cannot answer: "What does this lawyer
have to show that MoreInLaw - Online administrator has reviewed and approved them?"

**In plain terms:**

| | Nostr badge | Platform badge |
| --- | --- | --- |
| Is it a document the lawyer can show? | No — it is a relay network event | Yes — it is a .jpg image |
| Does it carry the firm's app name / branding? | No | Yes |
| Is it issued after human review? | No — issued at signup, before approval | Yes — issued only after Super Admin approves |
| Can a non-technical person verify it? | No — requires Nostr tooling | Yes — anyone can see the image |
| What is it for? | Cryptographic identity proof on Nostr | Visual credential / certificate of approval |

The two badges are not competing. They serve different audiences. The Nostr
badge speaks to the Nostr network. The platform badge speaks to the lawyer,
their clients, and anyone who needs to know they have been vetted by this firm.

---

## Problem 1 — Lawyers need a digital badge when they are approved

### For the attorney

Right now, when you (or a paralegal) approve a lawyer in the Super Admin
dashboard, nothing special happens beyond unlocking their account. The lawyer
gets a Nostr DM saying they are approved, but that is all.

The intended behavior — that the platform automatically generates a digital
lawyer badge card (a .jpg image with the lawyer's name, NPub, approval date,
and the MoreInLaw - Online authority) and makes it available
on MoreInLaw - Offline for the lawyer to save — does not exist yet. The database
table for it does not exist. The image generator does not exist. The API
endpoint MoreInLaw - Offline would call to download the badge does not exist.

**What you will see when this is done:**

- The Super Admin dashboard workflow stays exactly the same — you approve a
  lawyer and that is it. No extra steps.
- The lawyer opens MoreInLaw - Offline on their device, logs in, and sees their
  badge card displayed. They can save it to their phone.
- In the database (for audit), a `lawyer_badges` record is created with the
  timestamp of when the badge was issued.

### For the dev

New items to build:

**1. DB migration `webrtc/db/004_lawyer_badges.sql`**

New table: `lawyer_badges (id, npub, issued_at, badge_image TEXT, submission_id, badge_version SMALLINT, nostr_event_id VARCHAR(64))`

- `npub` UNIQUE FK → `users(npub)` ON DELETE CASCADE
- `badge_image` stores base64 data URL (same pattern as `affidavit_key`, `id_card_key`)
- `nostr_event_id` nullable — populated later when Nostr event is published

**2. New service `webrtc/src-rust/src/components/services/badge_generator.rs`**

Function: `generate_badge_image(full_name, npub, issued_at) -> Vec<u8>` (JPEG bytes)

- 800×500px, 85% quality
- Brand: dark navy bg, white text, gold accent (match existing MUI theme)
- Content: "VERIFIED LAWYER", full name, abbreviated NPub, issued date, "MIL - Online"
- New Cargo.toml deps: `imageproc`, `ab_glyph`, bundled `.ttf` via `include_bytes!()`

**3. Extend `approve_lawyer()` in `webrtc/src-rust/src/components/api/lawyer_onboarding.rs`**

After existing `UPDATE users SET approval_status='approved', reviewed_at=NOW()`:

- SELECT `full_name` + `submission_id` (JOIN users + affidavit_screening_submissions)
- Call `generate_badge_image()` → base64-encode
- `INSERT INTO lawyer_badges ... ON CONFLICT (npub) DO UPDATE` (upsert)
- Badge gen failure is non-fatal: log error, approval still succeeds

**4. New endpoint `GET /api/lawyers/badge`**

New file `webrtc/src-rust/src/components/api/badge.rs` or add to `lawyer_onboarding.rs`.

- Auth: JWT, role = "lawyer"
- Returns: `{ badge_image, issued_at, badge_version }` or 404 if not yet generated
- Register in `main.rs`

---

## Problem 2 — Super Admin cannot review Certificate of Indigency submissions

### For the attorney

The Super Admin dashboard currently has only one job: reviewing lawyer
applications (Affidavit of Lawyer submissions). It has no visibility into
Certificate of Indigency screening submissions at all.

Right now, CoI submissions go directly to the assigned lawyer, who approves
or rejects them. The Super Admin (paralegals) cannot see any of them.

The plan is for Super Admin to also be the human-in-the-loop gatekeeper for
Certificate of Indigency — the same way they are for lawyer applications.
MoreInLaw - Offline mobile will eventually have a CoI submission feature, and it
must route to Super Admin review before any output is given to the client.
That means the Super Admin dashboard must have a second section added now —
before MoreInLaw - Offline mobile begins.

**What you will see when this is done:**

- The Super Admin dashboard sidebar will have two sections:
  "Lawyer Onboarding" (existing) and "Indigency Screening" (new).
- Clicking "Indigency Screening" shows a filtered list of all Certificate of
  Indigency submissions (pending / approved / rejected).
- Clicking any submission opens a detail view: the certificate image,
  the AI classification result, and approve/reject buttons with a
  required notes field for rejections.
- The lawyer who was assigned the submission can still see their own queue.
  No change to their workflow.

### For the dev

New items to build:

**1. New backend file `webrtc/src-rust/src/components/api/superadmin_screening.rs`**

Four new endpoints, all requiring `role == "super_admin"`:

| Method | Path | What it does |
|--------|------|--------------|
| GET | `/api/superadmin/screenings` | List all CoI submissions; query param: `status` filter |
| GET | `/api/superadmin/screenings/{id}` | Detail: submission data + certificate image + AI label/confidence |
| POST | `/api/superadmin/screenings/{id}/approve` | Set `status='approved'`, `reviewed_at=NOW()`, optional notes |
| POST | `/api/superadmin/screenings/{id}/reject` | Set `status='rejected'`, `reviewer_notes` required |

The existing `POST /screening/submissions/{id}/decision` (requires `role == "lawyer"`)
is unchanged. Super Admin gets its own separate endpoint set.

**2. Register new routes in `webrtc/src-rust/src/main.rs`**

**3. New React component `webrtc/src/components/SuperAdmin/IndigencyScreening/PendingScreeningsList.tsx`**

Mirror of `PendingLawyersList.tsx`. Displays CoI submissions in a DataGrid
(desktop) / Card stack (mobile) with status filter buttons (all/pending/approved/rejected),
AI label + confidence, client info, submission date, and a "Review" button.

**4. New React component `webrtc/src/components/SuperAdmin/IndigencyScreening/ScreeningReviewDetail.tsx`**

Mirror of `LawyerReviewDetail.tsx`. Shows:

- Certificate image (fetched via existing `POST /api/get_document` endpoint)
- AI classification results (label + confidence bar)
- Approve button (pending only)
- Reject button → expands notes form (required text before confirm)
- Route: `/superadmin/screenings/:id`

**5. Update `webrtc/src/components/SuperAdmin/SuperAdminMain.tsx`**

Add second sidebar button:

- Label: "Indigency Screening"
- Icon: `<AssignmentIcon />` (or equivalent MUI icon)
- Route: `/superadmin/screenings`
- Active state uses same left-border + background pattern as "Lawyer Onboarding"

---

## Problem 3 — MoreInLaw - Offline has no way to know when it has been approved

### For the attorney

Picture this: a lawyer downloads MoreInLaw - Offline on their device, completes
their registration — uploads their affidavit, ID, and selfie — and reaches
a "Pending Approval" screen. They close the app and wait.

Right now, they have absolutely no way to know when you have approved them,
except by opening the app again and manually trying to log in. There is no
notification. There is no badge appearing. The app just sits there.

This must be solved before MoreInLaw - Offline mobile development begins, because
the mobile app's pending-approval screen needs to know how it will behave.

The two apps — MoreInLaw - Online web and MoreInLaw - Offline mobile — currently share
no real-time channel other than the database and Nostr relays. The solution
uses both.

**What you will see when this is done (the lawyer's experience):**

- Lawyer submits registration on MoreInLaw - Offline. App shows: "Your application
  is under review. We'll let you know when it is approved."
- Super Admin approves in the web dashboard.
- Within about 60 seconds, MoreInLaw - Offline transitions automatically to the
  approved state — no manual re-login needed.
- The lawyer's badge card appears. They save it.
- They also receive a Nostr DM as an additional notification on any Nostr
  client they use.

**What changes for the approval workflow (attorney):** Nothing. You approve in
the dashboard exactly as today. The difference is entirely behind the scenes.

### For the dev

Three steps, ordered by priority:

**Step C1 — New polling endpoint (required before MoreInLaw - Offline mobile can build its pending screen)**

New endpoint: `GET /api/lawyers/approval-status`

- Auth: lightweight — Nostr challenge signature or pre-JWT token (TBD during MoreInLaw - Offline design)
- Returns: `{ approval_status: "pending" | "approved" | "rejected", rejection_feedback: string | null }`
- Register in `main.rs`
- MoreInLaw - Offline calls this every 60 seconds while on the pending approval screen

**Step C2 — Move NIP04 DM send from frontend to Actix backend (reliability fix)**

Currently `LawyerReviewDetail.tsx` calls `sendNip04DM()` after the approval API
call returns. If the browser closes between the two, no DM is sent. Move it to
the backend.

In `approve_lawyer()` and `reject_lawyer()` in `lawyer_onboarding.rs`:

- Use `nostr-sdk` v0.44.1 (already in Cargo.toml, not yet used for sending)
- Use `AUTODRAFTER_SECRET` env var (already exists) as sender private key
- Same 3 relays: `wss://relay.damus.io`, `wss://nos.lol`, `wss://relay.nostr.band`
- DM on approve: "Your MIL - Online lawyer account has been approved. Log in to MIL - Offline to access your badge."
- DM on reject: "Your MIL - Online lawyer account application was rejected. Reason: {feedback}"
- Remove `sendNip04DM()` call from `LawyerReviewDetail.tsx` once backend sends it

**Step C3 — MoreInLaw - Offline subscribes to incoming DMs (done during mobile build phase)**

When MoreInLaw - Offline is being built:

- Subscribe to kind 4 events tagged to the lawyer's pubkey on the 3 configured relays
- On DM receipt → immediately call `GET /api/lawyers/approval-status` (skip the 60-second wait)
- Nostr relays persist kind 4 events, so the DM will be waiting even if the app was not open at approval time
- The 60-second polling is the fallback; the Nostr DM is the fast path

---

## Order of Work

```
Before MoreInLaw - Offline mobile can be started:

  [1] Problem 1 — Badge pipeline (migration + generator + approve_lawyer() + endpoint)
  [2] Problem 3, Step C1 — Approval status polling endpoint

        ↓ these two unlock MoreInLaw - Offline login + badge screen ↓

In parallel with MoreInLaw - Offline mobile build:

  [3] Problem 2 — CoI in Super Admin dashboard (backend + frontend)
  [4] Problem 3, Step C2 — Move DM send to Actix backend

During MoreInLaw - Offline mobile build:

  [5] Problem 3, Step C3 — DM subscription on mobile
```

---

## Quick Test Checklist

**Problem 1 — Badge pipeline:**

- Approve a test lawyer in Super Admin → `SELECT * FROM lawyer_badges` shows new row
- Call `GET /api/lawyers/badge` with lawyer JWT → valid JPEG base64 in response
- Delete the row, call again → 404

**Problem 2 — CoI Super Admin:**

- Submit a Certificate of Indigency as a test client
- Log into Super Admin → "Indigency Screening" tab visible
- Submission appears in the list
- Approve → `screening_submissions.status = 'approved'` in database
- Reject with notes → `reviewer_notes` stored

**Problem 3 — Cross-app notification:**

- Approve a lawyer in the web dashboard
- NIP04 DM arrives on a Nostr client (e.g., Damus, Primal) subscribed to the lawyer's NPub
- Call `GET /api/lawyers/approval-status` → returns `{ approval_status: "approved" }`
