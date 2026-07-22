# MIL - Online — Account Badge Architecture (all roles)

> Status: Lawyer platform badge **implemented and shipping**. This revision
> generalizes the design to **all account types** and aligns it to the
> MIL - Online Security Plan (`docs/plan-docs/MIL-Online Security.md`).
> Original lawyer-only plan confirmed 2026-05-29 ([redacted]);
> generalized 2026-07-22.

---

## Context

Every MIL - Online account is a Nostr identity (npub/nsec) with a role. Today
only **lawyers** receive a badge on approval. This document extends the badge
concept to **all five roles** — Client, Lawyer, Super Admin, Tech Admin,
Paralegal — while keeping the two-layer model (server-authoritative platform
badge + decentralized Nostr badge) already built for lawyers.

A "badge" in this project has always carried a dual meaning, and both layers
apply to every role:

- **Platform badge** — a PostgreSQL record + generated `.jpg` card image.
  Server-authoritative, gated behind JWT, deliverable as a file to the owner.
  This is what the MIL - Online ecosystem (web app, MIL - Offline, future
  integrations) uses to display and gate.
- **Nostr badge** — a signed, relay-portable event. Cryptographically
  verifiable by anyone holding the issuer's public key. Currently a custom
  kind 10777; NIP-58 migration is a tracked future decision (see
  [Nostr Badge Layer](#nostr-badge-layer)).

The badge is an **attestation of role and standing**, not a user attribute.
It is issued at the moment the platform first vouches for that account in that
role, and it is revocable.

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
| Nostr kind 10777 signing `sign_lawyer()` + `POST /api/badge` | `.../authentication/lawyer_auth.rs`, `main.rs:377` | ✅ shipped |
| Nostr publication `publishBadge()` | `webrtc/src/components/Utils/NostrUtilsMan.ts`, `generateKey.tsx` | ✅ shipped (with a known timing issue, below) |

**Storage reality:** S3 is disabled in production. The badge image is stored as
a base64 `data:image/jpeg;base64,...` string in a PostgreSQL `TEXT` column, the
same as `profile_pic_url`, `affidavit_key`, `id_card_key`, `selfie_key`. When
S3 is re-enabled the migration path is identical (base64 → S3 key in the same
column). No new storage infrastructure is introduced by this plan.

---

## Generalizing to All Roles

### Issuance triggers per role

Each role earns its badge at the point where the platform first vouches for it.
These are existing account-lifecycle touchpoints — the badge hook is added
alongside the existing write, best-effort, exactly as `approve_lawyer()` does.

| Role | Issuance trigger | Backend touchpoint (existing) | Badge label | Approval gate before issuance? |
|---|---|---|---|---|
| **Lawyer** | Super Admin / Paralegal approves | `approve_lawyer()` (`lawyer_onboarding.rs`) | `VERIFIED LAWYER` | **Yes** — human review (already correct) |
| **Client** | Self-registration completes | `register_user()` (`authentication/global_auth.rs`) | `CLIENT` | No — issued at account creation |
| **Tech Admin** | Invite redeemed | `redeem_invite()` (`api/user_invites.rs`) | `TECH ADMIN` | Invite token *is* the gate (Super Admin issued it) |
| **Paralegal** | Invite redeemed | `redeem_invite()` (`api/user_invites.rs`) | `PARALEGAL` | Invite token *is* the gate |
| **Super Admin** | DB seed / first authenticated login (lazy) | seed migration or login path | `SUPER ADMIN` | N/A — seeded, out-of-band trust |

Key principle carried from the ticketing system: **the badge's role is bound
from server-side state (JWT claims / the row being written), never from a
client-supplied field.** A client cannot request a `SUPER ADMIN` badge. This is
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
    badge_type     TEXT         NOT NULL,   -- 'lawyer' | 'client' | 'tech_admin' | 'paralegal' | 'super_admin'
    issued_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    badge_image    TEXT         NOT NULL,   -- base64 data URL (or S3 key when enabled)
    submission_id  BIGINT,                  -- lawyers only; NULL otherwise
    badge_version  SMALLINT     NOT NULL DEFAULT 1,
    nostr_event_id VARCHAR(64),             -- kind 10777 event ID (hex), nullable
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
- **Migration approach:** keep `lawyer_badges` readable, or migrate rows into
  `account_badges` with `badge_type='lawyer'`. Prefer a view or a data-copy
  migration so the shipped `GET /api/lawyers/badge` keeps working during
  transition. Follow the idempotent `IF NOT EXISTS` / `DO $$ ... EXCEPTION`
  style of the existing migrations.

### Generalized generation

`generate_badge_image()` already takes `(full_name, npub, issued_at)`. Add a
`badge_type` (or a `label` + accent color) parameter so the header text and
accent vary by role while the layout, fonts, and border stay identical:

```
generate_badge_image(full_name, npub, issued_at, badge_type)
  → header label per role (VERIFIED LAWYER / CLIENT / TECH ADMIN / …)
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

### Access control — ASVS V4 / OWASP A01 (Broken Access Control)

- **Self-scoped reads.** `GET /api/account/badge` filters on the caller's own
  npub from JWT claims. There is no request parameter naming *whose* badge to
  fetch, so there is no IDOR surface. This satisfies §2.3: "every query includes
  the requester's identity."
- **Server-bound role.** `badge_type` is derived from the account row / JWT
  role at issuance time, never from client input — the same rule the ticketing
  system applies to `reporter_role`. Prevents privilege-label forgery.
- **Admin actions gated.** Any cross-account badge view, manual (re)issue, or
  revoke is gated behind the existing role guards (`require_super_admin_role`,
  or inline `require_head_tech_admin` where relevant). No frontend-only gating.

### Cryptographic storage — ASVS V6 / OWASP A02

- The badge card image **contains PII** (full name + npub). Under §2.4 the
  highest-sensitivity fields (encrypted nsec, affidavit content, liveliness
  artifacts, case descriptions) get pgcrypto column encryption. The badge image
  is lower sensitivity (it is a credential the user is meant to display), so it
  stays plaintext `TEXT` **but** this should be an explicit, recorded decision,
  not an omission. **Open item:** confirm badge_image is out of pgcrypto scope.
- The Nostr badge is signed with `AUTODRAFTER_SECRET` (Secp256k1). That key is
  an issuer key and falls under §2.5 / §3.2 operator key custody — it must not
  be logged and is not the per-user nsec.

### Key management & the nsec — §2.5

- The Security Plan states the **nsec is server-generated, Argon2-encrypted at
  rest, and unlocked by the user's password** (server-side signing) or decrypted
  browser-side. The **current** Nostr badge flow publishes kind 10777 from the
  client using the lawyer's nsec (`publishBadge` in `generateKey.tsx`). Under
  the server-side-unlock session model this publication should move
  **server-side** (Actix signs *and* publishes during the authenticated session)
  so the nsec is never handled outside the defined key-management path.
  **Alignment action:** when the session model in §6 of the Security Plan is
  finalized, revisit where kind 10777 is published.

### The timing problem is a security defect, not just UX

- Today kind 10777 is published at the **last step of signup — before** Super
  Admin approval. This broadcasts an MIL-Online-attested `is_lawyer: true`
  claim for an unvetted account. Against the threat model's "Rogue/Malicious
  Lawyer" and attestation-integrity concerns, this is a **false attestation**
  window.
- **Alignment action (all roles):** publish the Nostr badge **only after** the
  role's issuance gate passes — post-approval for lawyers, post-redeem for
  invite roles, post-registration for clients. This matches the platform-badge
  timing, which is already correct (issued in `approve_lawyer`, not at signup).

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

- `badge_type` is a closed enum. Validate against the fixed role set before any
  insert; reject anything else up front (schema-first, per §2.3).

### Data portability & retirement — threat model + §2.5

- The platform badge is deliverable to its owner (the "save to device" flow),
  supporting the operator-abuse mitigation "Contact data portability."
- On account deletion the `ON DELETE CASCADE` destroys the badge row alongside
  the account; only the npub may survive in tamper-evident audit logs.

### Summary mapping

| Badge concern | Security Plan anchor | Control |
|---|---|---|
| Read only your own badge | ASVS V4 / A01, §2.3 | `WHERE npub = claims.sub`; no IDOR param |
| Role label integrity | ASVS V4 / A01 | `badge_type` from server state, not request |
| Admin (re)issue / revoke | ASVS V4, §2.3 | role-guard middleware + audit log |
| PII in badge image | ASVS V6 / A02, §2.4 | explicit "plaintext, out of pgcrypto scope" decision |
| Nostr signing key | §2.5, §3.2 | `AUTODRAFTER_SECRET` never logged; issuer-key custody |
| nsec handling for publish | §2.5, §6 | move publication server-side under final session model |
| Pre-approval attestation | Threat model | publish Nostr badge only post-gate |
| Issuance/revocation trail | ASVS V7 / A09, §2.8 | `log_event()` badge.* entries |
| Deletion | §2.5 retirement | `ON DELETE CASCADE`, npub-only in logs |

---

## Nostr Badge Layer

*(Retained from the original plan — still accurate. Applies per-role: the
attestation tags carry the account's role instead of hardcoding `is_lawyer`.)*

**Event kind:** custom kind **10777** — proprietary, **not** part of any NIP.
The official standard is **NIP-58** (kind 30009 badge definition, kind 8 award,
kind 10008 profile badges, kind 30008 badge set). Kind 10777 works as a
closed-system attestation within MIL - Online but is invisible to other Nostr
clients. Migrating to NIP-58 would make each role badge natively verifiable by
any Nostr client — a future decision, not a blocker.

**Current kind 10777 payload** (generalize `is_lawyer` → the account's role):
```
kind: 10777
pubkey: {account hex pubkey}
tags:
  ["verified_by", "npub1q4eg9xkd2mck5wkk90dhwrmw0pqxd503rtqhdak4z9ejjr74sgnsksx0f9"]
  ["attr", "role", "lawyer" | "client" | "tech_admin" | "paralegal" | "super_admin"]
  ["Domain:", "localhost.test"]
  ["attestation", "autodrafter_signature", "{hex_sig}"]
```

- **Signing:** `sign_lawyer()` in `authentication/lawyer_auth.rs` (Secp256k1,
  `AUTODRAFTER_SECRET`). Generalize to a role-agnostic `sign_account_badge()`
  (or pass role through) so non-lawyer roles can be attested.
- **Verification:** `verify_attribute()` (secp256k1 ECDSA) against MIL - Online's
  public key.
- **Two-layer model:** the Nostr layer proves the credential publicly without
  trusting the server; the platform layer gates access and delivers the image.
  Complementary, not redundant.
- **`nostr_event_id`** links the two layers; nullable, populated after the
  client (or server, post-session-model) confirms publication.
- **Optional QR:** the card image can embed a QR of the npub so a scanner can
  look up and verify the kind 10777 event independently (`qrcode` crate;
  `bardecoder` already present). Optional, no schema change.

---

## What Does NOT Change

- Super Admin dashboard and the approval/invite flows stay where they are.
- The shipped lawyer badge keeps working throughout the generalization
  (alias route + data migration).
- Certificate-of-indigency and affidavit screening pipelines are untouched.
- The Nostr relay-consistency caveat still applies (publishing relay set must
  overlap the reading relay set, exact URLs incl. trailing slash).

---

## Open Questions (non-blocking)

- **Q1 — Revocation vs. UPSERT.** `revoked_at` is added above so a badge can be
  revoked (role change, offboarding, staff departure) without losing the audit
  row. Confirm whether re-issue should UPSERT-in-place (bump `badge_version`) or
  insert a new row and set `revoked_at` on the old. Security Plan §3.5
  (offboarding) leans toward retaining history → prefer revoke + reissue for
  privileged roles, UPSERT for clients.
- **Q2 — pgcrypto scope for `badge_image`.** Confirm the badge image stays
  plaintext (see A02 above). Record the decision either way.
- **Q3 — Nostr publication location.** Server-side vs client-side, pending the
  §6 session-model decision in the Security Plan.
- **Q4 — Super Admin lazy issuance.** Seeded accounts have no natural "creation
  event" in application code — issue on first authenticated login, or in the
  seed migration itself. Confirm.
- **Q5 — Image dimensions / per-role visual differentiation.** 800×500 JPEG @85%
  confirmed for lawyers; confirm the per-role label + accent palette.

---

## Implementation Sequence (when scope expands beyond docs)

1. `0XX_account_badges.sql` — new table + data migration from `lawyer_badges`.
2. `cargo sqlx prepare` after applying the migration to the dev DB.
3. Generalize `generate_badge_image()` with a `badge_type` param + per-role test.
4. Add best-effort `attempt_badge_generation()` calls in `register_user()`
   (client), `redeem_invite()` (tech_admin/paralegal), and the Super Admin path.
5. Add `GET /api/account/badge`; keep `GET /api/lawyers/badge` as an alias.
6. Wire `log_event()` for `badge.issued` / `badge.revoked`.
7. Move (or confirm) Nostr kind 10777 publication to post-gate per role;
   generalize the attestation tag to `role`.
8. Frontend: role-aware badge screen; "save to device"; 404 → "badge pending".
