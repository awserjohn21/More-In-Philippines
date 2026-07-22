# MIL - Online — Account Badge Architecture (all roles)

> Status: Lawyer platform badge **implemented and shipping**. Account badges are
> now an **adopted product requirement** (management, ~2026-07-21), so this is no
> longer an exploratory generalization — it is the **leading written spec**,
> ahead of the User Stories doc (Rev. 6), for extending the badge to **all
> account roles**. Aligned to the MIL - Online Security Plan
> (`docs/plan-docs/MIL-Online Security.md`) and User Stories
> (`docs/plan-docs/MIL-Online User Stories.md`).
> Original lawyer-only plan confirmed 2026-05-29 ([redacted]);
> generalized 2026-07-22.

> **Corrections in this revision (2026-07-22, verified against the live `webrtc/`
> code).** Badges are now a required feature (dropped all "scope creep" framing).
> **Scope decided:** platform badge for every Host-local role; Nostr attestation
> for **Contact Lawyers only**. **Signing decided:** two-tier — Host-signed
> per-lawyer vouching + maintainer-signed Host directory announcements. Factual
> fixes: stale `generateKey.tsx` reference → `accountCreation.tsx` /
> `faceVerification.tsx`; storage migrates to **GCS**, not S3; **pgcrypto is not
> shipped**; **`POST /api/badge` is currently unauthenticated**; the lawyer
> approval gate is **bypassed at signup**; role set reconciled (Client →
> End-user; **Paralegal is a live, implemented role**; Maintainer excluded).

---

## Context

Every MIL - Online account is a Nostr identity (npub/nsec) with a role. Today only
**Contact Lawyers** receive a badge on approval. This document extends the badge
concept to **all Host-local roles** — End-user, Contact Lawyer, Super Admin,
Tech Admin / Head Tech Admin, and Paralegal — while keeping the two-layer model
(server-authoritative platform badge + decentralized Nostr badge) already built
for lawyers.

Terminology follows the federation model: "Server" → "Host", "Client" →
"End-user". The **Maintainer** is the software vendor, not a Host-local account,
and is **out of scope**. **Paralegal is a live, fully implemented role** — the
User Stories Rev. 6 doc omits it, but the repo implements it end-to-end
(`is_paralegal`, `paralegal_auth.rs`, `require_super_admin_or_paralegal`,
frontend routes + tab-permissions persona); User Stories should re-add it.

A "badge" in this project has always carried a dual meaning. Both layers are
defined below; **which layers a given role receives is set by the decided scope**
(platform for all roles, Nostr for Contact Lawyers only):

- **Platform badge** — a PostgreSQL record + generated `.jpg` card image.
  Server-authoritative, gated behind JWT, deliverable as a file to the owner.
  This is what the MIL - Online ecosystem (web app, MIL - Offline, future
  integrations) uses to display and gate. **Issued for every role.**
- **Nostr badge** — a signed, relay-portable event. Cryptographically
  verifiable by anyone holding the issuer's public key. Currently a custom
  kind 10777; NIP-58 migration is a tracked future decision (see
  [Nostr Badge Layer](#nostr-badge-layer)). **Issued for Contact Lawyers only**
  — internal/privileged roles are never broadcast to public relays.

The badge is an **attestation of role and standing**, not a user attribute.
It is issued at the moment the platform first vouches for that account in that
role. It is **revocable at the platform layer** (`revoked_at`); the Nostr layer,
once broadcast, is only advisorily revocable (see
[Revocation](#revocation--linkage)).

---

## Current Implementation State (verified in repo, 2026-07-22)

The lawyer platform badge is **built and wired**. This is no longer a plan for
lawyers — it is the reference implementation the other roles generalize from.

| Piece | Location | State |
|---|---|---|
| Table `lawyer_badges` (incl. `nostr_event_id`) | `webrtc/db/004_lawyer_badges.sql` | ✅ shipped |
| `generate_badge_image()` — 800×500 JPEG, navy/gold, "VERIFIED LAWYER" | `webrtc/src-rust/src/components/services/badge_generator.rs` | ✅ shipped |
| `attempt_badge_generation()` — best-effort, non-fatal | `webrtc/src-rust/src/components/api/lawyer_onboarding.rs:163` | ✅ shipped |
| Hook in `approve_lawyer()` | `.../lawyer_onboarding.rs:238` | ✅ shipped |
| `GET /api/lawyers/badge` (JWT, lawyer role) | `webrtc/src-rust/src/components/api/badge.rs` | ✅ shipped |
| Route registration | `webrtc/src-rust/src/main.rs:342` | ✅ shipped |
| Nostr kind 10777 signing `sign_lawyer()` + `POST /api/badge` | `.../authentication/lawyer_auth.rs`, `main.rs:377` | ⚠️ shipped — but route is **unauthenticated** (see [Present defects](#present-defects-fix-first)) |
| Nostr publication `publishBadge()` | `webrtc/src/components/Utils/NostrUtilsMan.ts:100`, called from `Admin/Auth/signup/accountCreation.tsx:118` and `faceVerification.tsx:98` | ⚠️ shipped — client-side, pre-approval (see [Present defects](#present-defects-fix-first)) |

*(An earlier revision cited `generateKey.tsx` for the publish call; that file no
longer exists — the real callers are `accountCreation.tsx` / `faceVerification.tsx`.)*

**Storage reality:** S3 is disabled in production and object storage is migrating
to **GCP/GCS** (S3 is not being re-enabled). The badge image is stored as a
base64 `data:image/jpeg;base64,...` string in a PostgreSQL `TEXT` column, the
same as `profile_pic_url`, `affidavit_key`, `id_card_key`, `selfie_key`. When
GCS is enabled the migration path is identical (base64 → **GCS object key** in the
same column). No new storage infrastructure is introduced by this plan.

---

## Generalizing to All Roles

### Issuance triggers per role

Each role earns its **platform** badge at the point where the platform first
vouches for it. These are existing account-lifecycle touchpoints — the badge hook
is added alongside the existing write, best-effort, exactly as `approve_lawyer()`
does. Only the Contact Lawyer additionally gets a **Nostr** badge.

| Role | Issuance trigger | Backend touchpoint (existing) | Badge label | Nostr layer? | Gate before issuance |
|---|---|---|---|---|---|
| **Contact Lawyer** | Super Admin approves the application | `approve_lawyer()` (`lawyer_onboarding.rs:238`) | `VERIFIED LAWYER` | **Yes** | **Human approval — issued IFF approved** (see [C2](#present-defects-fix-first)) |
| **End-user** | Self-registration completes | `register_user()` (`authentication/global_auth.rs`) | `END-USER` | No | None — issued at account creation |
| **Tech Admin** | Invite redeemed | `redeem_invite()` (`api/user_invites.rs`) | `TECH ADMIN` | No | Invite token *is* the gate (Super Admin issued it) |
| **Paralegal** | Invite redeemed | `redeem_invite()` (`api/user_invites.rs`) | `PARALEGAL` | No | Invite token *is* the gate |
| **Super Admin** | DB seed / first authenticated login (lazy) | seed migration or login path | `SUPER ADMIN` | No | N/A — seeded, out-of-band trust |

Key principle carried from the ticketing system: **the badge's role is bound
from server-side state (JWT claims / the row being written), never from a
client-supplied field.** An account cannot request a `SUPER ADMIN` badge. This is
an access-control requirement (see [Security Alignment](#security-plan-alignment),
ASVS V4 / OWASP A01).

### Generalized schema — `account_badges`

Rename/supersede `lawyer_badges` with a role-agnostic table. The lawyer row
shape is preserved; a `badge_type` column carries the role, and the
lawyer-specific `submission_id` FK becomes nullable (only lawyers have an
affidavit submission).

```sql
-- 0XX_account_badges.sql  (supersedes 004_lawyer_badges.sql)
CREATE TABLE IF NOT EXISTS public.account_badges (
    id             SERIAL       PRIMARY KEY,
    npub           TEXT         NOT NULL,
    badge_type     TEXT         NOT NULL,   -- 'lawyer' | 'end_user' | 'tech_admin' | 'paralegal' | 'super_admin'
    issued_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    badge_image    TEXT         NOT NULL,   -- base64 data URL (or GCS object key when enabled)
    submission_id  BIGINT,                  -- lawyers only; NULL otherwise
    badge_version  SMALLINT     NOT NULL DEFAULT 1,
    nostr_event_id VARCHAR(64),             -- kind 10777 event ID (hex); lawyers only, NULL for other roles
    revoked_at     TIMESTAMPTZ,             -- NULL = active (see Q1)
    CONSTRAINT account_badges_npub_key UNIQUE (npub),
    FOREIGN KEY (npub)
        REFERENCES public.users(npub) ON DELETE CASCADE,
    FOREIGN KEY (submission_id)
        REFERENCES public.affidavit_screening_submissions(id) ON DELETE SET NULL
);
```

Notes:
- `UNIQUE (npub)` keeps one active badge per account; re-issue is an UPSERT that
  bumps `badge_version` (matches the shipped lawyer behavior).
- `ON DELETE CASCADE` on `npub` satisfies the Security Plan retirement rule
  (§2.5): badge is destroyed with the account; the npub may persist only in
  audit logs as a bare identifier.
- `badge_type` is written from server-side role, never from the request body.
  It is a closed enum over the Host-local roles above (no `maintainer`).
- `nostr_event_id` is populated for **Contact Lawyers only**; it stays NULL for
  every other role by design (no Nostr layer for internal roles).
- FKs verified against the current schema: `users.npub` is UNIQUE and
  `affidavit_screening_submissions.id` is BIGINT, so both references are valid.
- **Migration approach:** keep `lawyer_badges` readable, or migrate rows into
  `account_badges` with `badge_type='lawyer'`. Prefer a view or a data-copy
  migration so the shipped `GET /api/lawyers/badge` keeps working during
  transition. Follow the idempotent `IF NOT EXISTS` / `DO $$ ... EXCEPTION`
  style of the existing migrations. *(Schema-versioning note: the paralegal
  `is_paralegal` column currently lives only in the live/dev DB and the sqlx
  offline cache, not in a checked-in migration — worth closing that gap when this
  migration lands.)*

### Generalized generation

`generate_badge_image()` already takes `(full_name, npub, issued_at)`. Add a
`badge_type` (or a `label` + accent color) parameter so the header text and
accent vary by role while the layout, fonts, and border stay identical:

```
generate_badge_image(full_name, npub, issued_at, badge_type)
  → header label per role (VERIFIED LAWYER / END-USER / TECH ADMIN / …)
  → optional per-role accent color (gold stays the default MIL - Online mark)
```

The pure-function, testable-in-isolation shape is preserved. The existing
`badge_generates_nonempty_jpeg` test extends to one case per role.

### Generalized endpoint

Collapse the lawyer-specific route into a role-agnostic one that returns the
**caller's own** badge, scoped by `claims.sub` (npub):

```
GET /api/account/badge         → caller's own badge (any authenticated role)
  200 { badge_image, badge_type, issued_at, badge_version }
  404 { error: "Badge not yet issued", code: "NOT_FOUND" }
```

- Keep `GET /api/lawyers/badge` as a thin alias during transition (already
  shipped and referenced by any lawyer UI).
- The query stays `WHERE npub = claims.sub` — a user can only ever read their
  own badge. Cross-account reads (an admin viewing someone's badge) require a
  separate, role-gated admin endpoint and must be audit-logged.

---

## Security Plan Alignment

This section maps the badge system onto `docs/plan-docs/MIL-Online Security.md`.
It is the primary addition of this revision.

### Present defects (fix first)

Two issues exist in the shipping code today and undercut the doc's own
access-control claims. They are the real false-attestation hole and must be fixed
before — or alongside — the generalization. Fixing publish *timing* while the
signing endpoint stays open closes nothing.

- **C1 — `POST /api/badge` is unauthenticated.** The route is registered bare at
  `main.rs:377` with no `bearer_auth_middleware` and no role guard, unlike the
  wrapped `/lawyers/badge` (`main.rs:341-346`). Anyone can obtain an
  `AUTODRAFTER_SECRET`-signed kind-10777 event asserting **any role** — an open
  attestation oracle. **Fix:** register it under the authenticated scope with a
  role guard, binding the signed role from JWT claims / the DB row, never the
  request body. Better: fold signing into the server-side, post-gate issuance
  flow so no standalone client-callable signing endpoint exists at all.

- **C2 — A lawyer badge must be issued if and only if the Super Admin approves
  the application.** The authoritative signal is `users.approval_status =
  'approved'`, written only by `approve_lawyer()` (`lawyer_onboarding.rs:225`;
  route `POST /api/superadmin/lawyers/{npub}/approve`). The AI **lawyer
  screening** (affidavit + certificate ONNX workers) is **advisory only** — it
  writes the machine `processing_state` (`queued`→`running`→`completed`) and
  compliance fields, and **never** the approve/reject verdict
  (`affidavit_processor.rs` does not touch `status`), so it must **not** gate
  issuance. Three things currently break the rule and must be fixed together:
  1. `register_user()` inserts lawyers as `'approved'` at signup
     (`global_auth.rs:39-49`, `// TEMPORARY`) → change to `'pending'` for
     lawyers, so `approve_lawyer()` is the real gate.
  2. The Nostr kind-10777 badge is published **client-side at signup,
     pre-approval** (`accountCreation.tsx:106-118`, `faceVerification.tsx:89-98`)
     → remove/neutralize; never publish at signup.
  3. Drive **both** the platform badge and the Nostr publish from the single
     server-side chokepoint — the `Ok(_)` success arm of `approve_lawyer()`
     (`lawyer_onboarding.rs:237-246`), where `attempt_badge_generation()` already
     sits (`:238`).
  - **Open point:** the approve route is guarded by
    `require_super_admin_or_paralegal`, so a **Paralegal can also approve**.
    Confirm whether Paralegal approval likewise issues the lawyer badge
    (consistent with their firm-wide vetting role) or whether issuance is
    restricted to Super Admin approval only.

### Access control — ASVS V4 / OWASP A01 (Broken Access Control)

- **Self-scoped reads.** `GET /api/account/badge` filters on the caller's own
  npub from JWT claims. There is no request parameter naming *whose* badge to
  fetch, so there is no IDOR surface. This satisfies §2.3: "every query includes
  the requester's identity."
- **Server-bound role.** `badge_type` is derived from the account row / JWT
  role at issuance time, never from client input — the same rule the ticketing
  system applies to `reporter_role`. Prevents privilege-label forgery. (Note this
  invariant is currently violated by C1 above until `/api/badge` is gated.)
- **Admin actions gated.** Any cross-account badge view, manual (re)issue, or
  revoke is gated behind the existing role guards (`require_super_admin_role`,
  or inline `require_head_tech_admin` where relevant). No frontend-only gating.

### Cryptographic storage — ASVS V6 / OWASP A02

- The badge card image **contains PII** (full name + npub). The Security Plan
  §2.4 *proposes* pgcrypto column encryption for the highest-sensitivity fields
  (encrypted nsec, affidavit content, liveliness artifacts, case descriptions),
  but **pgcrypto is not implemented in any current migration** — it is an Open
  Decision in User Stories, and only app-layer chat encryption
  (`CHAT_ENCRYPTION_KEY`) actually ships. The badge image is lower sensitivity
  (it is a credential the user is meant to display), so it stays plaintext `TEXT`.
  Record this as an explicit decision: **`badge_image` is out of scope for a
  future pgcrypto rollout**; revisit only if/when pgcrypto lands.
- The Nostr badge is signed with `AUTODRAFTER_SECRET` (Secp256k1). That key is
  an issuer key and falls under §2.5 / §3.2 operator key custody — it must not
  be logged and is not the per-user nsec. (See [Nostr Badge Layer](#nostr-badge-layer)
  for the two-tier signing decision that limits where this key is used.)

### Key management & the nsec — §2.5

- The Security Plan states the **nsec is server-generated, Argon2-encrypted at
  rest, and unlocked by the user's password** for server-side signing during the
  session. User Stories Rev. 6 confirms this **server-side nsec-unlock session
  model** as the chosen direction (Security §6 still lists it as open — doc
  drift). The **current** Nostr badge flow publishes kind 10777 from the client
  using the lawyer's nsec (`publishBadge` in `NostrUtilsMan.ts:100`, called from
  `accountCreation.tsx` / `faceVerification.tsx`). Under the chosen session model
  this publication **moves server-side** (Actix signs *and* publishes during the
  authenticated session), so the nsec is never handled outside the defined
  key-management path. This is realized by C2 item 3 (publish from the
  `approve_lawyer()` chokepoint).

### Timing (symptom of C1/C2, not a separate defect)

- Today kind 10777 is published at the **last step of signup — before** Super
  Admin approval (`accountCreation.tsx:106-118`, `faceVerification.tsx:89-98`).
  This broadcasts an MIL-Online-attested lawyer claim for an unvetted account —
  a **false-attestation window** against the threat model's "Rogue/Malicious
  Lawyer" concern.
- This is a **symptom** of C1 (open oracle) and C2 (bypassed gate), not a
  standalone issue: publishing only "post-gate" does nothing while the oracle
  stays open. The fix is C2 items 1–3 — issue both layers only from the
  `approve_lawyer()` success arm, server-side.

### Logging & monitoring — ASVS V7 / OWASP A09

- **Never log badge image bodies** (they are large and contain PII). The shipped
  code logs only `npub` + error on failure — keep that pattern.
- **Audit-log issuance and revocation.** Use the existing `log_event()`
  (`services/audit_log.rs`, fire-and-forget) to record
  `badge.issued` / `badge.revoked` / `badge.reissued` with `{ npub, badge_type,
  badge_version }`. This extends the existing high-signal audit set
  (`account_admin.invite_redeemed`, etc.) and satisfies §2.3's "audit log of
  privileged reads/writes."

### Input validation — ASVS V5

- `badge_type` is a closed enum over the Host-local roles. Validate against the
  fixed role set before any insert; reject anything else up front (schema-first,
  per §2.3).

### Data portability & retirement — threat model + §2.5

- The platform badge is deliverable to its owner (the "save to device" flow),
  supporting the operator-abuse mitigation "Contact data portability."
- The **Contact Lawyer's Nostr badge** is the concrete consumer of the Nostr
  layer: it becomes part of the signed export bundle a Contact carries when
  leaving a Host, so any receiving Host can verify its authenticity (User Stories
  → Data portability). Internal-role platform badges are display/gating only.
- On account deletion the `ON DELETE CASCADE` destroys the badge row alongside
  the account; only the npub may survive in tamper-evident audit logs.

### Summary mapping

| Badge concern | Security Plan anchor | Control |
|---|---|---|
| `/api/badge` signing endpoint (C1) | ASVS V4 / A01, §2.3 | **must gate** — currently unauthenticated; bind role from JWT |
| Read only your own badge | ASVS V4 / A01, §2.3 | `WHERE npub = claims.sub`; no IDOR param |
| Role label integrity | ASVS V4 / A01 | `badge_type` from server state, not request |
| Lawyer badge issued IFF approved (C2) | ASVS V4, threat model | issue both layers only from `approve_lawyer()`; insert `'pending'` at signup |
| Admin (re)issue / revoke | ASVS V4, §2.3 | role-guard middleware + audit log |
| PII in badge image | ASVS V6 / A02, §2.4 | plaintext, out of (not-yet-shipped) pgcrypto scope — recorded decision |
| Nostr signing key | §2.5, §3.2 | `AUTODRAFTER_SECRET` never logged; two-tier custody (directory only) |
| nsec handling for publish | §2.5, §6 | server-side signing/publish under the chosen session model |
| Pre-approval attestation | Threat model | symptom of C1/C2 — issue only from the approval chokepoint |
| Issuance/revocation trail | ASVS V7 / A09, §2.8 | `log_event()` badge.* entries |
| Deletion | §2.5 retirement | `ON DELETE CASCADE`, npub-only in logs |

---

## Nostr Badge Layer

*(Applies to **Contact Lawyers only**. The attestation tag carries the account's
role rather than hardcoding `is_lawyer`.)*

**Event kind:** custom kind **10777** — proprietary, **not** part of any NIP.
The official standard is **NIP-58** (kind 30009 badge definition, kind 8 award,
kind 10008 profile badges, kind 30008 badge set). Kind 10777 works as a
closed-system attestation within MIL - Online but is invisible to other Nostr
clients. Migrating to NIP-58 would make the lawyer badge natively verifiable by
any Nostr client — a future decision, not a blocker. (NIP-58's issuer-pubkey
model also fits the Host-signed decision below.)

### Signing authority — decision brief (DECIDED: two-tier)

Who vouches? The pros/cons are recorded rationale; the outcome is approved.

*Option 1 — Global maintainer key (current: `AUTODRAFTER_SECRET`,
`verified_by: <autodrafter npub>`).*
- Advantages: zero re-architecture (shipped); single trust anchor (verifiers pin
  one key); uniform brand signal; key custody with the maintainer.
- Disadvantages: **contradicts the federation model** (the maintainer is a vendor
  that never vets lawyers — a hollow attestation); **catastrophic blast radius**
  (the secret must either ship on every Host — one breach forges the whole
  federation — or run as a central signing service that breaks Host independence
  and leaks per-Host approvals); all-or-nothing rotation; pulls liability onto
  the vendor rather than the operator/PIC.

*Option 2 — Host-signed / per-Host (operator nsec, `verified_by: <Host npub>`).*
- Advantages: honest, model-aligned trust (the vetting entity signs); **contained
  blast radius** (one Host breach ≠ the federation); per-Host rotation/revocation;
  liability with the operator; faithful multi-homing (Host A's signature present,
  Host B's absence meaningful); reuses the operator nsec + server-side-unlock
  infra (§2.5/§3.2); aligns with future NIP-58.
- Disadvantages: distributed verification (depends on the Global Host Directory to
  bootstrap Host-key trust — mitigable: badge embeds the Host endpoint so the
  verifier can fetch the announced key); variable operator opsec; portability =
  authenticity, not auto-trust (the receiving Host still re-vets); more events
  under multi-homing.

**DECIDED — two-tier:** per-lawyer vouching is **Host-signed** (operator nsec,
`verified_by` = **Host npub**, per-Host standing). The maintainer key
(`AUTODRAFTER_SECRET`) signs **only Host-level directory announcements** ("this
npub is a legitimate Host"). This gives a global trust *root for Hosts* — what a
verifier needs to bootstrap — without the forge-the-whole-federation risk.

**Current kind 10777 payload** (role-carrying; `verified_by` becomes the Host npub):
```
kind: 10777
pubkey: {account hex pubkey}
tags:
  ["verified_by", "<Host operator npub>"]     # was a hardcoded MIL - Online npub
  ["attr", "role", "lawyer"]                    # Contact Lawyer only
  ["Domain:", "<host domain>"]
  ["attestation", "host_signature", "{hex_sig}"]
```

- **Signing:** `sign_lawyer()` in `authentication/lawyer_auth.rs` (Secp256k1).
  Re-target it to sign with the **Host operator nsec** (server-side, session
  unlock) rather than `AUTODRAFTER_SECRET`; reserve `AUTODRAFTER_SECRET` for
  directory announcements. A role-agnostic `sign_account_badge()` is unnecessary
  for now since only lawyers get the Nostr layer.
- **Verification:** `verify_attribute()` (secp256k1 ECDSA) against the **Host's**
  public key (resolved from the directory / the badge's embedded Host endpoint).
- **Two-layer model:** the Nostr layer proves the credential publicly without
  trusting the server; the platform layer gates access and delivers the image.
  Complementary, not redundant.
- **`nostr_event_id`** links the two layers; nullable, populated **after the
  server publishes** (part of the C2 server-side issuance flow). *Today nothing
  writes it back — the issuance path must `UPDATE` the row's `nostr_event_id`
  after publication (see [Revocation & linkage](#revocation--linkage)).*
- **Optional QR:** the card image can embed a QR of the npub so a scanner can
  look up and verify the kind 10777 event independently (`qrcode` crate;
  `bardecoder` already present). Optional, no schema change.

### Revocation & linkage

- **Revocation is asymmetric.** The **platform layer** is authoritative for
  gating: set `revoked_at` and the ecosystem stops honoring the badge. The
  **Nostr layer** cannot be reliably retracted once broadcast (relays need not
  honor deletions), so it is **advisory** — verifiers must re-check the badge's
  current Host/platform status rather than trust the event's mere existence.
  Optionally publish a NIP-09 (kind 5) deletion as best-effort. This is moot for
  internal roles (no Nostr layer). It also argues for keeping privileged roles
  off public relays entirely.
- **`nostr_event_id` write-back** is currently missing; the server-side issuance
  flow must persist it after publication so the two layers stay linked.

---

## What Does NOT Change

- Super Admin dashboard and the approval/invite flows stay where they are.
- The shipped lawyer badge keeps working throughout the generalization
  (alias route + data migration).
- Certificate-of-indigency and affidavit screening pipelines are untouched (they
  remain **advisory** inputs to the human approval decision, never gates).
- The Nostr relay-consistency caveat still applies (publishing relay set must
  overlap the reading relay set, exact URLs incl. trailing slash).

---

## Open Questions

**Decided (recorded above, no longer open):** badge scope (platform = all roles,
Nostr = Contact Lawyers only); signing authority (two-tier — Host-signed vouching
+ maintainer-signed directory); session-model direction (server-side nsec
unlock); role set (End-user, not "Client"; Paralegal is a live role; Maintainer
excluded).

**Blocking (must be resolved to ship correctly):**
- **C1 — gate `POST /api/badge`** (currently unauthenticated).
- **C2 — issue the lawyer badge IFF approved:** insert lawyers `'pending'`, stop
  the client-side signup publish, issue both layers from `approve_lawyer()`. Plus
  the open point: does **Paralegal** approval also issue the badge, or Super Admin
  only?

**Blocked on decision:**
- **Q2 — pgcrypto scope for `badge_image`.** Moot until pgcrypto exists at all;
  record `badge_image` as plaintext / out of scope for now.

**Non-blocking:**
- **Q1 — Revocation vs. UPSERT.** Confirm whether re-issue UPSERTs in place
  (bump `badge_version`) or inserts a new row and sets `revoked_at` on the old.
  Security Plan §3.5 (offboarding) leans toward retaining history → prefer revoke
  + reissue for privileged roles, UPSERT for end-users.
- **Q4 — Super Admin lazy issuance.** Seeded accounts have no natural "creation
  event" in application code — issue on first authenticated login, or in the seed
  migration itself. Confirm.
- **Q5 — Image dimensions / per-role visual differentiation.** 800×500 JPEG @85%
  confirmed for lawyers; confirm the per-role label + accent palette.
- **Doc reconciliation:** User Stories Rev. 6 should re-add Paralegal and the
  badge feature on its next revision (this doc leads for now).

---

## Implementation Sequence (when scope expands beyond docs)

1. **Fix the present defects first (code):** gate `POST /api/badge` (C1); insert
   lawyers as `'pending'` in `register_user()` and stop the client-side signup
   Nostr publish (C2).
2. `0XX_account_badges.sql` — new table + data migration from `lawyer_badges`.
3. `cargo sqlx prepare` after applying the migration to the dev DB.
4. Generalize `generate_badge_image()` with a `badge_type` param + per-role test.
5. Add best-effort platform-badge issuance in `register_user()` (end-user),
   `redeem_invite()` (tech_admin/paralegal), and the Super Admin path.
6. Add `GET /api/account/badge`; keep `GET /api/lawyers/badge` as an alias.
7. Wire `log_event()` for `badge.issued` / `badge.revoked`.
8. Move Nostr kind-10777 issuance server-side into the `approve_lawyer()`
   chokepoint; sign with the **Host operator nsec** (not `AUTODRAFTER_SECRET`),
   set `verified_by` = Host npub, and `UPDATE` `nostr_event_id` after publish.
9. Frontend: role-aware badge screen; "save to device"; 404 → "badge pending".
