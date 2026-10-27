# MoreInLaw - Online — Account Badge Architecture (all roles)

> Status: Lawyer platform badge **implemented and shipping**. Account badges are
> now an **adopted product requirement** (management, ~2026-07-21), so this is no
> longer an exploratory generalization — it is the **leading written spec**,
> ahead of the User Stories doc (Rev. 6), for extending the badge to **all
> account roles**. Aligned to the MoreInLaw - Online Security Plan
> (`docs/plan-docs/MIL-Online Security.md`) and User Stories
> (`docs/plan-docs/MIL-Online User Stories.md`).
> Original lawyer-only plan confirmed 2026-05-29;
> generalized 2026-07-22.

> **Update (post-AD-100).** Tech Admin was removed entirely (migration 045, issue #272/AD-100)
> after this doc's "four-value enum" status update below was written. `badge_type` is now a
> **three-value enum** — `lawyer` / `paralegal` / `super_admin` (`badge_issuance.rs`'s
> `VALID_BADGE_TYPES`, and the `account_badges_badge_type_check` CHECK constraint in
> `db/dump.sql`). Existing Tech Admin badges were relabelled `paralegal` and reissued on next
> login as part of that migration. Every "four roles" / "tech_admin" reference below is
> historical — describing the badge system as it stood between 2026-07-27 and migration 045 —
> **not** the current schema. Issuance for `super_admin`/`paralegal` is also no longer spread
> across separate per-role login functions (as the touchpoint table below describes) — it's
> consolidated into `unified_auth.rs`'s `gate_and_issue_session()`.

> **Status update (2026-07-27).** The generalization described in this doc is
> **implemented and shipping**: C1 and C2 (below) are both fixed, `account_badges`
> (migration 018) is live, `GET /api/account/badge` is the primary read endpoint,
> and per-role issuance is wired at every touchpoint this doc specifies. Two
> changes landed on top of the original plan:
> - **The End-user badge was removed entirely** (demo-day decision, 2026-07-24).
>   Self-registration vouches for nothing, so the badge attested no real
>   standing. Badges now cover **lawyer, tech_admin, paralegal, super_admin**
>   only; `badge_type` is a four-value enum (migration 020). Tech Admin,
>   Paralegal, and Super Admin badges are all issued **automatically** with no
>   human-approval gate (invite redemption / lazy first login are themselves the
>   trust gate) — only the lawyer badge has an approval step, because only
>   lawyer applications require vetting.
> - **The Nostr layer's event kind changed from 10777 to 30777**, and its tag
>   set was trimmed (2026-07-27). See the rewritten
>   [Nostr Badge Layer](#nostr-badge-layer) section — the original kind was a
>   correctness bug (it silently capped each Host to one live lawyer badge) that
>   had never actually been exercised end-to-end (`nostr_event_id` was NULL for
>   every issued lawyer badge until this fix).
>
> Sections below keep their original (2026-07-22) wording where still accurate,
> with inline notes marking what shipped differently or is now resolved. Treat
> `FIXED`/`SHIPPED` markers as authoritative over any "present defect" or
> "blocking" framing that follows them in the same section.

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

Every MoreInLaw - Online account is a Nostr identity (npub/nsec) with a role. Today only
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
  This is what the MoreInLaw - Online ecosystem (web app, MoreInLaw - Offline, future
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
| Table `lawyer_badges` (incl. `nostr_event_id`) | `db/migrations/archive/018_account_badges.sql` copied it into `account_badges`; dropped by `074_drop_legacy_tables.sql` | ⛔ superseded |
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

> **SHIPPED (2026-07-27), superseded (post-AD-100).** This table described the issuance map as
> of 2026-07-27. Tech Admin no longer exists (migration 045/AD-100) — its row below is
> historical only. `Paralegal`/`Super Admin` issuance is also no longer per-role-login-function
> as shown — both now go through `unified_auth.rs`'s `gate_and_issue_session()`. Current,
> accurate touchpoints: Contact Lawyer via `approve_lawyer()` (unchanged); Paralegal via
> `redeem_invite()` for new accounts, `gate_and_issue_session()`'s lazy backfill for existing
> ones; Super Admin via `gate_and_issue_session()`'s lazy backfill on first login.

| Role | Issuance trigger | Backend touchpoint (existing) | Badge label | Nostr layer? | Gate before issuance |
|---|---|---|---|---|---|
| **Contact Lawyer** | Super Admin **or Paralegal** approves the application | `approve_lawyer()` (`api/lawyer_onboarding.rs`) | `VERIFIED LAWYER` | **Yes** | **Human approval — issued IFF approved** (fixed; see C2) |
| ~~**Tech Admin**~~ | ~~Invite redeemed; lazy backfill on login for pre-existing accounts~~ | ~~`redeem_invite()` (`api/user_invites.rs`); `attempt_account_badge_if_absent()` in `verify_tech_admin_login`~~ | ~~`TECH ADMIN`~~ | — | **Role removed entirely, migration 045/AD-100 — row kept for historical reference only** |
| **Paralegal** | Invite redeemed; lazy backfill on login for pre-existing accounts | `redeem_invite()` (`api/user_invites.rs`); lazy backfill now in `gate_and_issue_session()` (`unified_auth.rs`) | `PARALEGAL` | No | Invite token *is* the gate — automatic, no approval step |
| **Super Admin** | First authenticated login (lazy) | `gate_and_issue_session()` (`unified_auth.rs`) | `SUPER ADMIN` | No | N/A — seeded, out-of-band trust — automatic |

Key principle carried from the ticketing system: **the badge's role is bound
from server-side state (JWT claims / the row being written), never from a
client-supplied field.** An account cannot request a `SUPER ADMIN` badge. This is
an access-control requirement (see [Security Alignment](#security-plan-alignment),
ASVS V4 / OWASP A01).

### Generalized schema — `account_badges`

> **SHIPPED** (`db/migrations/archive/018_account_badges.sql`, narrowed by
> `020_remove_end_user_badge.sql`, narrowed again by `045` when Tech Admin was removed —
> migration 045/AD-100). The SQL below is now stale: it shows the four-role enum from
> 2026-07-27, not the current three-role one (`lawyer` / `paralegal` / `super_admin`). Trust
> `db/dump.sql`'s actual `account_badges_badge_type_check` CHECK constraint over this snippet.

`account_badges` supersedes `lawyer_badges`. The lawyer row shape is preserved;
a `badge_type` column carries the role, and the lawyer-specific `submission_id`
FK is nullable (only lawyers have an affidavit submission).

```sql
-- db/migrations/archive/018_account_badges.sql + 020_remove_end_user_badge.sql
CREATE TABLE IF NOT EXISTS public.account_badges (
    id             BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    npub           TEXT         NOT NULL,
    badge_type     TEXT         NOT NULL,   -- 'lawyer' | 'tech_admin' | 'paralegal' | 'super_admin'
    issued_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    badge_image    TEXT         NOT NULL,   -- base64 data URL (or GCS object key when enabled)
    submission_id  BIGINT,                  -- lawyers only; NULL otherwise
    badge_version  SMALLINT     NOT NULL DEFAULT 1,
    nostr_event_id VARCHAR(64),             -- kind 30777 event ID (hex); lawyers only, NULL for other roles
    revoked_at     TIMESTAMPTZ,             -- NULL = active
    CONSTRAINT account_badges_badge_type_check
        CHECK (badge_type IN ('lawyer', 'tech_admin', 'paralegal', 'super_admin')),
    FOREIGN KEY (npub)
        REFERENCES public.users(npub) ON DELETE CASCADE,
    FOREIGN KEY (submission_id)
        REFERENCES public.affidavit_screening_submissions(id) ON DELETE SET NULL
);
-- One ACTIVE badge per account; re-issue REVOKES the old row (retaining
-- history) and INSERTs a fresh one, so this is a partial unique index rather
-- than a plain UNIQUE(npub) — see Q1's resolution below.
CREATE UNIQUE INDEX uq_account_badges_active
    ON public.account_badges (npub) WHERE revoked_at IS NULL;
```

Notes:
- **Re-issue model (Q1 resolved): revoke + reissue for every role.** All badges
  now share one model — the old active row is stamped `revoked_at` and a new row
  is inserted, retaining full history (Security Plan §3.5 offboarding). The
  original per-role split (UPSERT for end-user, revoke+reissue for privileged
  roles) no longer applies since the end-user badge was removed.
- `ON DELETE CASCADE` on `npub` satisfies the Security Plan retirement rule
  (§2.5): badge is destroyed with the account; the npub may persist only in
  audit logs as a bare identifier.
- `badge_type` is written from server-side role, never from the request body
  (`services/badge_issuance.rs::VALID_BADGE_TYPES`, checked before every insert).
  It is a closed enum over the four vouched-for roles (no `end_user`,
  no `maintainer`).
- `nostr_event_id` is populated for **Contact Lawyers only**; it stays NULL for
  every other role by design (no Nostr layer for internal roles).
- `lawyer_badges` was kept readable during the transition and has since been dropped
  (migration 074); `GET /api/lawyers/badge` remains a thin alias reading from `account_badges`.
- The paralegal `is_paralegal` column and its gap versus the checked-in
  migrations were closed alongside this work (`db/migrations/010`,
  `webrtc/db/dump.sql`).

### Generalized generation

> **SHIPPED** (`services/badge_generator.rs`).

`generate_badge_image(full_name, npub, issued_at, badge_type)` takes a
`badge_type` parameter; header text and accent color vary by role while the
layout, fonts, and border stay identical:

```
generate_badge_image(full_name, npub, issued_at, badge_type)
  → header label per role (VERIFIED LAWYER / TECH ADMIN / PARALEGAL / SUPER ADMIN)
  → per-role accent color (gold for lawyer, steel/amber for staff roles — the
  teal Tech Admin accent was removed along with that role, migration 045/AD-100)
```

The pure-function, testable-in-isolation shape is preserved. The
`badge_generates_nonempty_jpeg_per_role` test covers all four roles (the
End-user case was removed with the badge itself).

### Generalized endpoint

> **SHIPPED** (`api/badge.rs`).

```
GET /api/account/badge         → caller's own badge (any authenticated role)
  200 { badge_image, badge_type, issued_at, badge_version }
  404 { error: "Badge not yet issued", code: "NOT_FOUND" }
```

- `GET /api/lawyers/badge` remains a thin alias reading from `account_badges`
  during the transition (already shipped and referenced by the lawyer UI).
- The query is `WHERE npub = claims.sub` — a user can only ever read their own
  badge. Cross-account reads (an admin viewing someone's badge) would require a
  separate, role-gated admin endpoint and audit logging; none exists today.
- Frontend access is role-gated at the route level: `Routes.tsx`'s `/badge`
  `allowedRoles` is `["lawyer", "super_admin", "paralegal"]` (narrowed further
  when Tech Admin was removed, migration 045/AD-100) — no
  `"client"` (2026-07-27, following the end-user badge removal), and the shared
  `Profile.tsx` tab is gated on `isLawyer` for the same reason.

---

## Security Plan Alignment

This section maps the badge system onto `docs/plan-docs/MIL-Online Security.md`.
It is the primary addition of this revision.

### Present defects — BOTH FIXED (2026-07-27)

> Kept below for the audit trail / rationale. Neither defect exists in the
> current code.

Two issues existed in the shipping code and undercut the doc's own
access-control claims — the real false-attestation hole.

- **C1 — FIXED. `POST /api/badge` was unauthenticated.** The route was
  registered bare with no `bearer_auth_middleware` and no role guard. Anyone
  could obtain an `AUTODRAFTER_SECRET`-signed kind-10777 event asserting **any
  role** — an open attestation oracle. **Fix applied:** the standalone endpoint
  and its handler (`sign_lawyer`) were **removed entirely**, not just gated —
  `main.rs` carries an explicit comment noting the removal. Badge signing is
  now server-side only, driven from `approve_lawyer()`'s success arm. The
  orphaned helper functions this left behind (`verify_attribute`,
  `hash_metadata`, `sign_hash`, `create_secp` in `lawyer_auth.rs`) were deleted
  2026-07-27 — none had any remaining caller.

- **C2 — FIXED. A lawyer badge is issued if and only if the Super Admin (or
  Paralegal) approves the application.** The authoritative signal is
  `users.approval_status = 'approved'`, written only by `approve_lawyer()`
  (route `POST /api/host/lawyers/{npub}/approve`). The AI **lawyer
  screening** (affidavit + certificate ONNX workers) is **advisory only** — it
  writes the machine `processing_state` (`queued`→`running`→`completed`) and
  compliance fields, and **never** the approve/reject verdict
  (`affidavit_processor.rs` does not touch `status`), so it does not gate
  issuance. The three fixes landed together:
  1. `register_user()` now inserts lawyers as `'pending'` at signup (clients
     stay `'approved'`), so `approve_lawyer()` is the real gate.
  2. The Nostr badge publish was removed from the client-side signup flow
     (`accountCreation.tsx`, `faceVerification.tsx`); `publishBadge()` in
     `NostrUtilsMan.ts` had zero remaining callers and was deleted 2026-07-27.
  3. Both the platform badge (`attempt_account_badge`) and the Nostr publish
     (`publish_lawyer_badge`) fire together from the `approve_lawyer()` success
     arm.
  - **Open point resolved:** the approve route is guarded by
    `require_super_admin_or_paralegal`, and **Paralegal approval does issue the
    lawyer badge** — the route's role guard is treated as the gate, with no
    additional restriction to Super Admin only. This is an intentional decision,
    not an oversight, consistent with Paralegal's firm-wide vetting role.

### Access control — ASVS V4 / OWASP A01 (Broken Access Control)

- **Self-scoped reads.** `GET /api/account/badge` filters on the caller's own
  npub from JWT claims. There is no request parameter naming *whose* badge to
  fetch, so there is no IDOR surface. This satisfies §2.3: "every query includes
  the requester's identity."
- **Server-bound role.** `badge_type` is derived from the account row / JWT
  role at issuance time, never from client input — the same rule the ticketing
  system applies to `reporter_role`. Prevents privilege-label forgery. (C1 fixed
  — there is no longer a client-callable signing endpoint at all.)
- **Admin actions gated.** Any cross-account badge view, manual (re)issue, or
  revoke is gated behind the existing role guards (`require_super_admin_role`).
  (`require_head_tech_admin` no longer exists — removed with the Tech Admin
  role, migration 045/AD-100.) No frontend-only gating.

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
  drift). **FIXED:** the Nostr publish is now entirely server-side
  (`services/nostr_badge.rs::publish_lawyer_badge`), signed with the **Host
  operator key** (`HOST_OPERATOR_NSEC`) rather than the lawyer's nsec at all —
  the lawyer's own nsec is never involved in badge publication. The client-side
  `publishBadge()` (which used the lawyer's nsec) has been deleted.

### Timing — FIXED (was a symptom of C1/C2, not a separate defect)

- Previously kind 10777 was published at the **last step of signup — before**
  Super Admin approval, broadcasting a lawyer claim attested by MoreInLaw - Online for an
  unvetted account — a false-attestation window against the threat model's
  "Rogue/Malicious Lawyer" concern. **Fixed** alongside C1/C2: both badge layers
  now issue only from the `approve_lawyer()` success arm, server-side, and the
  client-side signup publish was removed.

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

| Badge concern | Security Plan anchor | Control | Status |
|---|---|---|---|
| `/api/badge` signing endpoint (C1) | ASVS V4 / A01, §2.3 | endpoint removed entirely; signing is server-side only | **FIXED** |
| Read only your own badge | ASVS V4 / A01, §2.3 | `WHERE npub = claims.sub`; no IDOR param | shipped |
| Role label integrity | ASVS V4 / A01 | `badge_type` from server state, not request | shipped |
| Lawyer badge issued IFF approved (C2) | ASVS V4, threat model | issue both layers only from `approve_lawyer()`; insert `'pending'` at signup | **FIXED** |
| Admin (re)issue / revoke | ASVS V4, §2.3 | role-guard middleware + audit log | shipped (issue); revoke has no admin entrypoint yet |
| PII in badge image | ASVS V6 / A02, §2.4 | plaintext, out of (not-yet-shipped) pgcrypto scope — recorded decision | shipped |
| Nostr signing key | §2.5, §3.2 | `AUTODRAFTER_SECRET` never logged; two-tier custody (directory only) | shipped |
| nsec handling for publish | §2.5, §6 | server-side signing/publish; Host operator key, never the lawyer's nsec | **FIXED** |
| Pre-approval attestation | Threat model | issue only from the approval chokepoint | **FIXED** |
| Issuance/revocation trail | ASVS V7 / A09, §2.8 | `log_event()` badge.* entries | shipped |
| Deletion (platform layer) | §2.5 retirement | `ON DELETE CASCADE`, npub-only in logs | shipped |
| Deletion (Nostr layer) | §2.5 retirement | structurally unenforceable on public relays — permanent once broadcast; in-band `status` supersession is the best available mitigation | open, mitigated (see Nostr Badge Layer) |

---

## Nostr Badge Layer

*(Applies to **Contact Lawyers only**. The attestation tag carries the account's
role rather than hardcoding `is_lawyer`.)*

> **Rewritten 2026-07-27.** This section originally proposed kind 10777 and
> flagged a future NIP-58 migration as an open decision. Both have changed:
> the kind is now **30777** (a correctness fix, not a stylistic one — see
> below), and NIP-58 migration is **explicitly rejected**, not merely deferred.

**Event kind:** custom kind **30777** — proprietary, **not** part of any NIP.
The official standard is **NIP-58** (kind 30009 badge definition, kind 8 award,
kind 10008 profile badges, kind 30008 badge set).

**DECIDED (2026-07-27): closed federation, no NIP-58 migration.** The Global
Server Directory and lawyer multi-homing are designed to work **only between
MoreInLaw - Online instances** — including white-labelled ones running under a firm's
own branding. Worked example: Lawyer A registers with *Gaming Firm* and *Baller
Firm*, both MoreInLaw - Online Hosts; he exists on both firms' servers, and each Host
independently vouches for him. Verification is Host-to-Host within that
federation, bootstrapped by the directory — not by any third-party Nostr
client. Kind 30777 being unrecognised by third-party Nostr apps (Damus,
Amethyst, Primal, Snort, YakiHonne, …) is therefore a **feature, not a defect**:
it keeps a legal credential from being rendered as a bare "VERIFIED LAWYER"
claim inside apps that cannot qualify the issuer, jurisdiction, or liability
behind it. This **supersedes** the original "NIP-58 migration is a tracked
future decision, not a blocker" framing — it is now a rejected option, not a
deferred one.

*(Comparative research, requested separately: YakiHonne, a large Nostr client,
implements no NIP-58 badges at all — zero hits for kinds 30009/8/10008/30008
across its GitHub org. Its "badges" are activity-point gamification tiers
(Bronze/Silver/Gold/Platinum), and its actual identity verification is NIP-05.
Neither is a precedent for role attestation; if anything it reinforces treating
badging as a closed-federation credential rather than an open-ecosystem one.)*

**DECIDED (2026-09-25): the badge's visual identity is uniform, not Host-brandable, and
multi-Host attestation stays a backend fact — no stacked-badge UI.** Two separate questions
came up once a real per-instance white-labeling feature (`host_branding` — product name,
palette, icon/logo — see `origin/UI/UX-Rework`) started taking shape, and both were decided
the same way, for the same reason: this badge's entire value is that it means the same thing
to a client regardless of which Host issued it.
- **Visual identity is fixed platform-wide**, never Host- or lawyer-customizable — the SVG
  icon on lawyer cards and the generated JPEG platform badge (`badge_generator.rs`'s hardcoded
  GOLD accent) are hardcoded constants, not read from any per-Host config. `host_branding`
  governs general instance chrome (wordmark, colors, logo) and is deliberately never wired
  into either of these. The NIP-58 badge definition's name/description
  (`HOST_BADGE_NAME`/`HOST_BADGE_DESCRIPTION`) remain Host-configurable env vars, by design —
  every Host is expected to set them to the same value ("Certified MoreInLawyer"), but this
  is a documented convention, not a code-enforced one, so a future Host isn't locked out of
  ever needing a different value.
- **Multi-homing shows one badge, not several.** A lawyer independently vouched for by
  multiple Hosts (the Gaming Firm / Baller Firm example above) is a real, meaningful fact at
  the relay level — but the frontend's `hasBadge` stays a plain boolean scoped to whichever
  Host's site is being viewed. There's no UI concept of "verified at Firm A and Firm B."
  Revisit only if a concrete need for cross-Host attestation display shows up (e.g. a future
  cross-instance directory) — until then this is a decision, not a gap.

**Why the kind changed from 10777 to 30777 — a correctness bug, not a style
choice.** Kinds 10000–19999 are NIP-01 **replaceable**: a relay stores only the
latest event per `(pubkey, kind)`. Every lawyer badge is authored by the same
**Host operator key**, and the kind was a constant — so **every lawyer on a
Host shared one slot**. Approving a second lawyer would silently evict the
first lawyer's attestation from the relays. This broke the Gaming Firm / Baller
Firm scenario directly, and was **never caught in testing** because
`nostr_event_id` was NULL for every lawyer badge issued before this fix — the
publish had never actually succeeded end-to-end in this environment.
**Fix:** kinds 30000–39999 are **parameterized-replaceable** — relays key on
`(pubkey, kind, d)` — so adding `["d", "<lawyer hex pubkey>"]` gives each
*(Host, lawyer)* pair its own slot. This borrows only NIP-01's addressable-kind
*mechanic*; it is not a NIP-58 adoption, and the kind stays proprietary.

**Privacy assessment (requested, 2026-07-27) — public-relay publishing is
acceptable, with two mitigations.** `HOST_BADGE_RELAYS` points at public relays
by design (MoreInLaw - Online is a Nostr application; no federation-run relay
infrastructure exists or is planned). The apparent risk — that a relay query
like `{"kinds":[30777],"authors":["<Host>"]}` enumerates a Host's full lawyer
roster — turns out to be **no new disclosure**: `GET /db_api/lawyers` is
already **intentionally unauthenticated** (a public lawyer directory is a
product requirement) and already returns every approved lawyer's npub, enriched
with kind-0 profiles from the very same public relays. Roster enumeration,
cross-Host affiliation, and npub linkage are all already public via that
endpoint; the relay copy is convenience amplification, not a novel leak. The
one genuine residual risk is **permanence**: `/db_api/lawyers` drops a
struck-off lawyer immediately, but a relay event persists indefinitely (NIP-09
deletion is advisory, not enforced). This means the Security Plan §2.5 erasure
rule is **structurally unenforceable on the Nostr layer** — recorded here as an
explicit, accepted gap rather than left implicit. Two mitigations, both
included in the shipped event shape below:
- **In-band revocation status**, made possible specifically by the kind
  30777 fix: re-publishing to the same `(pubkey, kind, d)` *supersedes* the
  prior event, so a `["status", "active"|"revoked"]` tag lets a verifier read
  current state rather than trusting the event's mere existence — this is
  exactly what [Revocation & linkage](#revocation--linkage) below already
  required of verifiers, now actually enforceable. Best-effort NIP-09 kind-5
  deletion is still published alongside, belt-and-braces.
- **Data minimisation**: `verified_by` and `Domain:` were dropped from the
  event (see payload below) — `verified_by` is redundant (the event's own
  signature already is the attestation) and `Domain:` was the one tag adding
  disclosure beyond what `/db_api/lawyers` already serves. `d`/`p` are kept as
  the raw lawyer pubkey, deliberately not blinded — it is already public via
  the same endpoint, and blinding would only add a shared-secret rotation
  burden for no confidentiality gain.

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

**SHIPPED kind 30778 — the Host-level directory announcement.** Closes out the
"future Global Server Directory" placeholder referenced above and in
`nostr_badge.rs`'s module doc — this is now a concrete, implemented event
(`services::nostr_org_directory`), not just reserved intent:

```
kind: 30778                             # addressable/parameterized-replaceable
pubkey: <maintainer hex>                 # AUTODRAFTER_SECRET — the global trust root
tags:
  ["d", "<HOST_ORG_SLUG>"]              # one slot per org, e.g. "gaming-firm"
  ["p", "<Host operator hex pubkey>"]   # links to this Host's kind-30777 badges
  ["name", "<HOST_ORG_NAME>"]
  ["url", "<HOST_ORG_URL>"]
content: {"name": "<HOST_ORG_NAME>", "url": "<HOST_ORG_URL>"}   # human-readable mirror
```

A verifier resolves trust by chaining: fetch the 30778 event for a claimed org
slug (maintainer-signed, so its mere existence is the vouch) → read its `p` tag
→ that's the Host operator pubkey → fetch that pubkey's kind-30777 events →
those are the Host's vouched-for lawyers. `HOST_ORG_SLUG`/`_NAME`/`_URL` are
per-Host env vars (see [host-setup.md](host-setup.md)); signing reuses
`AUTODRAFTER_SECRET` and `HOST_BADGE_RELAYS` — no new secret or relay list.
Publishing is admin-triggered only (`POST
/api/host/organization/directory/republish`), same pattern as the
kind-30000 host-group roster — never auto-published at boot.

**SHIPPED kind 30777 payload** (`services/nostr_badge.rs`):
```
kind: 30777                             # addressable/parameterized-replaceable
pubkey: <Host operator hex>              # Host-authored — the signature IS the attestation
tags:
  ["d", "<lawyer hex pubkey>"]           # per-(Host,lawyer) slot — makes the kind addressable
  ["p", "<lawyer hex pubkey>"]           # subject, standard #p lookup
  ["attr", "role", "lawyer"]
  ["status", "active" | "revoked"]       # in-band revocation, see below
content: ""
```
`verified_by` and `Domain:` from the original sketch were dropped (see the
privacy assessment above); there is no separate `attestation`/signature tag —
the event's own signature (by the Host operator key) is the attestation.

- **Signing:** `services::nostr_badge::publish_lawyer_badge()` (secp256k1,
  Host operator nsec, `HOST_OPERATOR_NSEC`). The originally-sketched
  `sign_lawyer()` in `lawyer_auth.rs` was a **different** thing — a
  client-callable signing endpoint using `AUTODRAFTER_SECRET` — and was removed
  entirely as part of the C1 fix, not repurposed. `AUTODRAFTER_SECRET` stays
  reserved for Host-level directory announcements only. A role-agnostic
  `sign_account_badge()` remains unnecessary since only lawyers get the Nostr
  layer.
- **Verification:** a verifier checks the event's own signature against the
  issuing Host's public key (resolved from the directory / the badge's `pubkey`
  field), not via any verifier endpoint hosted by MoreInLaw - Online. The originally-
  sketched `verify_attribute()` served a different, now-removed flow (verifying
  `AUTODRAFTER_SECRET`-signed metadata events) and was deleted as dead code
  2026-07-27 — it was never wired to badge verification and had no route.
- **Two-layer model:** the Nostr layer proves the credential publicly without
  trusting the server; the platform layer gates access and delivers the image.
  Complementary, not redundant.
- **`nostr_event_id`** links the two layers; nullable, populated **after the
  server publishes** — `publish_lawyer_badge()` now `UPDATE`s the row itself
  right after a successful relay publish (see
  [Revocation & linkage](#revocation--linkage)).
- **Optional QR:** the card image can embed a QR of the npub so a scanner can
  look up and verify the kind 30777 event independently (`qrcode` crate;
  `bardecoder` already present). Optional, no schema change. Not implemented.

### Revocation & linkage

> **Partially improved 2026-07-27** by the kind 30777 fix — revocation now has
> real in-band signaling, though it still cannot force a relay to forget.

- **Revocation is asymmetric.** The **platform layer** is authoritative for
  gating: set `revoked_at` and the ecosystem stops honoring the badge. The
  **Nostr layer** cannot be reliably deleted once broadcast (relays need not
  honor NIP-09), so it is **advisory** — verifiers must re-check the badge's
  current Host/platform status rather than trust the event's mere existence.
  What changed: because kind 30777 is addressable, **re-publishing to the same
  `(pubkey, kind, d)` now supersedes the prior event** on every conforming
  relay, so a verifier reading the current event sees `["status", "revoked"]`
  rather than stale `"active"` data — this is a real state update, not just a
  best-effort deletion request. `services::nostr_badge::revoke_lawyer_badge()`
  implements the republish; it exists but is **not yet wired to any caller**,
  since there is no lawyer-badge revocation entrypoint in the product today.
  Still publish a best-effort NIP-09 (kind 5) deletion alongside, belt-and-
  braces. This is moot for internal roles (no Nostr layer) — keeping privileged
  roles off public relays remains the right call.
- **`nostr_event_id` write-back is shipped** — `publish_lawyer_badge()`
  `UPDATE`s `account_badges.nostr_event_id` immediately after a successful
  publish, so the two layers stay linked without a separate step.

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

**Decided and shipped:** badge scope (platform = lawyer/tech_admin/paralegal/
super_admin — **not** end-user, removed 2026-07-24; Nostr = Contact Lawyers
only); signing authority (two-tier — Host-signed vouching + maintainer-signed
directory); session-model direction (server-side nsec unlock, and further —
the Host operator key, never the lawyer's own nsec, signs the badge); role set
(End-user role exists for accounts, just without a badge; Paralegal is a live
role; Maintainer excluded); **NIP-58 migration is rejected, not deferred**
(closed federation is intentional, 2026-07-27); event kind is **30777**, not
10777 (correctness fix, 2026-07-27).

**Resolved (previously blocking):**
- **C1 — FIXED.** `POST /api/badge` removed entirely.
- **C2 — FIXED**, including the open point: **Paralegal approval does issue the
  lawyer badge**, same as Super Admin — no restriction.
- **Q1 — Revocation model.** Every remaining role uses revoke+reissue,
  retaining full history (the UPSERT-for-end-user split no longer applies since
  that badge was removed).
- **Q4 — Super Admin lazy issuance.** Shipped as first-authenticated-login via
  `gate_and_issue_session()` (`unified_auth.rs`) — the same lazy-backfill path also covers
  Paralegal accounts that predate the invite-redemption hook. (Originally also covered Tech
  Admin; that role no longer exists — migration 045/AD-100.)
- **Q5 — Per-role visual differentiation.** Shipped: gold (lawyer), steel (paralegal), amber
  (super_admin) — see `badge_generator.rs`'s `label_and_accent()`. (The teal Tech Admin accent
  no longer has a match arm; unknown `badge_type` values now fall back to gold.)

**Blocked on decision:**
- **Q2 — pgcrypto scope for `badge_image`.** Still moot — pgcrypto is not
  shipped anywhere in the codebase. `badge_image` remains recorded as plaintext
  / out of scope until that changes.

**New, opened by the 2026-07-27 work:**
- **Nostr layer erasure conflict (§2.5).** Recorded above as an explicit,
  accepted gap: a revoked lawyer's Nostr attestation persists on public relays
  indefinitely (mitigated, not solved, by in-band `status` supersession).
- **`revoke_lawyer_badge()` has no caller.** The function exists
  (`services/nostr_badge.rs`) but nothing in the product revokes a lawyer badge
  today — there is no "un-approve" or "disbar" flow. Wire it up if/when one is
  added.
- **Doc reconciliation:** User Stories Rev. 6 should re-add Paralegal, the
  badge feature, and the end-user-badge-removal decision on its next revision
  (this doc leads for now).

---

## Implementation Sequence — COMPLETED (2026-07-27)

> Kept as a historical record of the order this actually shipped in, plus the
> end-user removal that followed once all nine steps below were done.

1. ~~Fix the present defects first (code)~~ — **done**: `POST /api/badge`
   removed; lawyers insert `'pending'`; client-side signup publish removed.
2. ~~`account_badges` migration~~ — **done**: `018_account_badges.sql` +
   data-copy from `lawyer_badges`.
3. ~~`cargo sqlx prepare`~~ — **done**.
4. ~~Generalize `generate_badge_image()`~~ — **done**, per-role test included.
5. ~~Best-effort platform-badge issuance per role~~ — **done** for lawyer,
   tech_admin, paralegal, super_admin. (End-user issuance was added, then
   **removed** 2026-07-24 — see the status update at the top of this doc.)
6. ~~`GET /api/account/badge`~~ — **done**; `GET /api/lawyers/badge` kept as
   an alias.
7. ~~`log_event()` for `badge.issued`/`badge.revoked`/`badge.reissued`~~ —
   **done**.
8. ~~Move Nostr issuance server-side into `approve_lawyer()`~~ — **done**,
   then **corrected 2026-07-27**: kind 10777→30777 (fixes the one-badge-per-Host
   collision), `verified_by`/`Domain:` dropped, `status` tag added.
9. ~~Frontend: role-aware badge screen; "save to device"; 404 → "badge
   pending"~~ — **done**; further narrowed 2026-07-27 to exclude the `client`
   role entirely (route guard + `Profile.tsx` tab gating), and the pending
   copy is now role-aware (lawyer vs. staff wording differ).

**Follow-on, post-completion (2026-07-24/27):**
10. Remove the end-user badge: drop issuance, narrow the DB enum
    (`020_remove_end_user_badge.sql`), close the client-facing UI/route
    surface, update this doc + `CLAUDE.md`.
11. Fix the kind-10777→30777 replaceable-kind collision and ship the privacy
    mitigations (in-band `status`, tag minimisation) — see
    [Nostr Badge Layer](#nostr-badge-layer).
12. Backfill lazy issuance for pre-existing Tech Admin/Paralegal accounts.
13. Delete dead code orphaned by the C1 fix (`lawyer_auth.rs` helpers,
    `publishBadge()`).
