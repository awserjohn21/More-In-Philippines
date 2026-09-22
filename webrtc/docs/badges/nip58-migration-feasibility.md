# NIP-58 Migration Feasibility — kind 30777 → NIP-58

> **Status: assessment only. No migration is planned or underway.**
> Recorded 2026-09-03. Companion to
> [`lawyer-badge-architecture.md`](lawyer-badge-architecture.md), whose
> [Nostr Badge Layer](lawyer-badge-architecture.md#nostr-badge-layer) section
> holds the authoritative decision. This document exists so that decision is
> re-litigable on evidence rather than on a stale sentence.

## Why this document exists

`lawyer-badge-architecture.md` carried two contradictory statements about NIP-58
for over a year:

- Its 2026-07-22 Context section described NIP-58 as *"a tracked future
  decision"* — implying a migration was expected eventually.
- Its 2026-07-27 Nostr Badge Layer rewrite **rejected** NIP-58 outright on
  closed-federation grounds.

Anyone reading top-to-bottom hit the first framing first. This assessment sizes
what the migration would actually cost, so the answer doesn't have to be
re-derived from scratch each time someone notices the discrepancy. The stale
sentence itself has been corrected.

**Bottom line: the refactor is cheap in code and expensive in semantics, and
under a hard revocation requirement it is not a migration at all — only an
addition.**

Two things to know before reading further, because they bound the whole
question:

- **Kind 30777 is used for issuance, not for verification.** Nothing in this
  repo verifies a badge by reading a Nostr event; every gate queries the
  `account_badges` table. See
  [Which layer actually gates anything](#which-layer-actually-gates-anything).
- **Kind 30777 is used instead of NIP-58 for three concrete reasons**, not as an
  oversight: NIP-58 cannot express revocation, its badge definition requires a
  public image URL that does not exist here, and its one real benefit
  (third-party rendering) needs an event the server cannot sign. Those are
  [the three real costs](#the-three-real-costs) below.

## How big is the code surface?

Smaller than almost anyone assumes.

| Question | Answer |
|---|---|
| Files producing kind 30777 | **One** — [`services/nostr_badge.rs`](../../src-rust/src/components/services/nostr_badge.rs) (191 lines, ~50 of them module doc) |
| Callers | **Two**, both server-side approval chokepoints: `api/lawyer_onboarding.rs` (`approve_lawyer`) and `services/badge_request.rs` (`approve`) |
| In-repo readers / verifiers **of the Nostr event** | **Zero.** Nothing subscribes to or filters on 30777 — not the backend, not the frontend. Verification is defined as an out-of-band signature check against the Host operator pubkey. Every in-repo badge *check* reads the platform layer instead — see [Which layer actually gates anything](#which-layer-actually-gates-anything) |
| Tests touching it | **Zero.** No `#[cfg(test)]` in the module, no Rust `tests/` dir, `postman/collections/badges.json` asserts only `GET /api/lawyers/badge` platform fields, no Jest coverage |
| DB coupling | One nullable column, `account_badges.nostr_event_id VARCHAR(64)` |

Because there is no reader, **changing the kind breaks nothing inside this
repository.** That is the single biggest reason the mechanical refactor is cheap
— and also a warning: it means the existing pipeline is entirely unverified by
automation.

**Publishing is already inert in CI.** `docker-compose.yaml` never passes
`HOST_OPERATOR_NSEC` or `HOST_BADGE_RELAYS` into the backend container, so under
Newman the publish path always takes its "not set → skip" branch. Every failure
mode is a swallowed `warn!`/`error!`. A NIP-58 implementation would be exactly as
unverifiable by the current test suite, and would need real relay round-trip
scripts (in the style of `npm run verify:mls-relay`) to be trustworthy.

## Which layer actually gates anything

This section exists because the question *"why kind 30777 for both badging and
verifying?"* rests on a premise the code does not share, and anyone sizing a
migration needs the real answer first.

**The badge is two layers, and only one of them gates anything.**

| | Platform badge | Nostr badge (kind 30777) |
|---|---|---|
| Storage | `account_badges` row + base64 JPEG in Postgres | signed event on public relays |
| Authority | **authoritative for all access control** | advisory, portable proof |
| Who reads it | every in-repo check (below) | nobody in this repo — external verifiers only |
| Roles | lawyer, paralegal, super_admin | **lawyer only** |
| Revocation | `revoked_at` — immediate and binding | republish with `["status","revoked"]` — advisory |

The two are co-issued from the same chokepoint, so in practice a lawyer either
has both or neither. That is exactly why "gated on the lawyer's badge" and
"gated on kind 30777" sound interchangeable in conversation — but in code they
are not, and a protocol migration only touches the second one.

### The pro-bono check reads the platform layer, not the Nostr event

The pro-bono feature is the most substantial *consumer* of the badge, and worth
spelling out because it is easy to assume it verifies the Nostr attestation. It
does not — it runs a SQL query:

```rust
// paywall/src/services/probono.rs — lawyer_has_active_badge()
SELECT 1 FROM account_badges ab
JOIN users u ON u.npub = ab.npub
WHERE u.id = $1 AND ab.badge_type = 'lawyer' AND ab.revoked_at IS NULL
```

No relay round-trip, no signature check, no event fetch. Three call sites in
`paywall/src/handlers/probono.rs` gate on it (code generation, the approval
path, and the settings path), returning `LAWYER_NOT_BADGED` when it fails. The
main backend carries a near-identical copy —
`api/screening.rs::lawyer_badge_active_by_id()` — duplicated deliberately
because the paywall is a separate crate sharing only the database.

**This is the right design, and it should stay that way.** A gate that must
succeed synchronously inside a request cannot depend on a public relay being
reachable, and the platform layer is the authoritative one for revocation
anyway. Reading a relay here would make an authorization decision depend on
third-party network availability, and would honor a *stale* `status: active`
event if the relay had not yet received the supersession.

The practical consequence for this assessment: **a NIP-58 migration would not
touch the pro-bono gate, or any other gate, at all.** Those gates never see a
Nostr kind. The migration's entire blast radius is the publish path in
`nostr_badge.rs` and whatever external verifiers exist outside this repo.

### Every badge check in the codebase

All of them are platform-layer. None reads a Nostr event.

| Site | What it gates |
|---|---|
| `paywall/src/services/probono.rs::lawyer_has_active_badge` | pro-bono code generation — 3 call sites in `handlers/probono.rs` |
| `api/screening.rs::lawyer_badge_active_by_id` | `check_pro_bono_availability` (main backend's copy of the same rule) |
| `services/badge_issuance.rs::has_active_badge` | eligibility to *request* a badge (`badge_request.rs`) |
| `api/lawyer_onboarding.rs` — `has_badge` sub-select | the `has_badge` / `badge_request_status` columns in the Super Admin lawyer list (display + request triage) |
| `api/badge.rs` | `GET /api/account/badge` self-read, and its `GET /api/lawyers/badge` alias |
| `ProBonoCodeManager.tsx` | frontend: probes `/api/lawyers/badge`, fails closed to unbadged, hides the generate form |
| `ProfileBadge.tsx`, `AccountBadgePage.tsx`, `PendingLawyersList.tsx` | frontend display / request UI |

### Every badge grant in the codebase

| Site | Platform badge | Nostr 30777 |
|---|---|---|
| `api/lawyer_onboarding.rs::approve_lawyer` | ✅ `attempt_account_badge` | ✅ `publish_lawyer_badge` |
| `services/badge_request.rs::approve` | ✅ | ✅ |
| `api/user_invites.rs::redeem_invite` (paralegal) | ✅ | — |
| `unified_auth.rs::gate_and_issue_session` lazy backfill | ✅ `attempt_account_badge_if_absent` | — |

Revocation: `badge_issuance.rs` stamps `revoked_at` as part of revoke-and-reissue
(there is still no admin "disbar" entrypoint), and `nostr_badge.rs`'s
`revoke_lawyer_badge()` remains **dead code with no caller** — so a platform-layer
revocation today leaves the relay copy reading `status: active` indefinitely.
That gap is a live bug in the *current* design, independent of NIP-58, and it
would get strictly worse under NIP-58 (see cost 1 below).

## Protocol mapping

NIP-58 is three kinds, not one:

| Kind | Author | Replaceable? | Role |
|---|---|---|---|
| **30009** Badge Definition | issuer | addressable `(pubkey, kind, d)` | one per badge *type*; `d` = slug; carries `name` / `description` / `image` / `thumb` |
| **8** Badge Award | issuer | **no** — regular event | `a` → definition coordinate, `p` → recipient(s) |
| **30008** Profile Badges | **recipient** | addressable, `d = "profile_badges"` | the recipient *accepts*; this is what makes clients render the badge |

Current event → NIP-58 equivalent:

| Today (kind 30777) | Under NIP-58 |
|---|---|
| one addressable event per *(Host, lawyer)* | one 30009 definition per Host + one kind-8 award per lawyer |
| `["d", <lawyer hex>]` — the per-lawyer slot | award has no `d`; the definition's `d` is a constant slug (`certified-moreinlawyer`) |
| `["p", <lawyer hex>]` | unchanged, carried on the kind-8 award |
| `["attr","role","lawyer"]` | folded into the definition's identity / name |
| `["status","active"\|"revoked"]` | **no equivalent — NIP-58 specifies no revocation** |
| `content: ""` | the definition needs `name`/`description`/`image`/`thumb` |

Multi-homing works fine under NIP-58: each Host authors its own definition, and
because kind 8 is non-replaceable, awards from Host A and Host B coexist without
eviction. (The flip side: repeat approvals accumulate duplicate awards with no
dedupe — minor relay litter, not a correctness problem.)

## The three real costs

### 1. Revocation is lost, and cannot be recovered inside NIP-58

This is the decisive finding.

Today's revocation works *because* kind 30777 is addressable per lawyer:
republishing to the same `(pubkey, kind, d)` supersedes the prior event, so
`["status","revoked"]` is **readable current state** rather than an absence a
verifier has to infer. Kind 8 is a regular, non-replaceable event — permanent and
un-supersedable once published. NIP-58 defines no revocation mechanism.

Every workaround fails:

- **NIP-09 kind-5 deletion** — advisory; relays need not honor it. Already
  rejected as a primary mechanism in `nostr_badge.rs`'s module doc.
- **Republish the 30009 definition with a revoked marker** — the definition is
  *shared by every lawyer on the Host*. Marking it revoked revokes everyone.
  Structurally unusable.
- **A per-lawyer addressable status event alongside the award** — this works, and
  it is *precisely kind 30777*. You reinvent the event you set out to remove.

**Therefore: NIP-58 cannot replace kind 30777 while revocation is a
requirement. It can only be published in addition to it.** That reframes the
question from "migration" to "additive dual-publish" — strictly more code and
more operational surface than today, not less.

### 2. Kind 30009 needs a publicly-fetchable image URL, which does not exist

The definition carries `image` and `thumb` **URL** tags. Badge images today are
base64 `data:image/jpeg;base64,…` strings in a Postgres `TEXT` column
(`account_badges.badge_image`), reachable only through JWT-gated
`GET /api/account/badge`. There is no public URL for any badge image; S3 is
disabled and object storage is mid-migration to GCS.

Mitigating factor: the 30009 image is the *badge type's* artwork, not the
per-lawyer card — a single static asset per Host satisfies it. So this is a small
hosting task, not a dependency on the GCS migration. But it is net-new public
infrastructure that kind 30777 (`content: ""`, no image tags) needs none of.

### 3. The headline benefit does not materialize in phase 1

The entire argument for NIP-58 is that third-party clients (Damus, Amethyst,
Primal, Snort) recognize the kinds and render the badge. **They render only
badges the recipient has accepted via kind 30008** — authored by the *lawyer's*
key, which the server does not hold and, per the C2 / Security Plan §2.5 fix,
deliberately never touches for badge publication.

A phase 1 shipping 30009 + kind 8 without 30008 delivers:

- broader *machine* verifiability by NIP-58-aware tooling — real, but narrow;
- **zero** third-party profile rendering — the actual goal.

A lawyer-side accept flow is also a partial reopening of the client-side badge
publishing surface that C1/C2 closed. It is not equivalent to the old hole — the
lawyer would sign only their own acceptance, never an attestation of their own
role — but it warrants a security review rather than being waved through.

Finally, none of this touches the closed-federation rationale. Rendering a legal
credential as a bare "VERIFIED LAWYER" chip inside an app that cannot qualify
issuer, jurisdiction, or liability is the outcome the 2026-07-27 decision
deliberately avoided. NIP-58 adoption *causes* that outcome; it does not mitigate
it.

## Effort sizing

For additive dual-publish, phase 1, no kind 30008:

| Item | Location | Size |
|---|---|---|
| `ensure_badge_definition()` — publish + idempotently republish kind 30009 | `services/nostr_badge.rs` | ~60 lines |
| Kind-8 award builder, published alongside the existing 30777 event | `services/nostr_badge.rs` | ~50 lines |
| Persist award event id + definition coordinate — `nostr_event_id VARCHAR(64)` holds one id and is too narrow for a `30009:<host hex>:<slug>` coordinate | new migration + `webrtc/db/dump.sql` mirror + `cargo sqlx prepare` | 1 migration |
| Host static badge artwork + a public URL to serve it from | new asset + serving path | small, net-new |
| Env: definition slug, image URL | `.env.example`, `docker-compose.yaml` | trivial |
| Relay round-trip verification script (nothing else will catch a regression) | `scripts/` | ~half a day |

Check first: whether the pinned `nostr` / `nostr-sdk` **0.33.0**
(`src-rust/Cargo.toml`) exposes `Kind::BadgeDefinition` / `Kind::BadgeAward` and
the `EventBuilder::define_badge` / `award_badge` helpers. If they are present,
the builder work shrinks substantially; if not, the tags are hand-rolled exactly
as the current code does.

**≈2–3 engineering days** for additive phase 1, plus a security review of any
later kind-30008 flow. A *pure swap* (30777 deleted) is ~1 day — but violates the
revocation requirement and is not a real option.

## Recommendation

**Keep kind 30777. Do not migrate.**

NIP-58 is best recorded as *additive and conditional* rather than rejected
outright — the rejection is correct on current requirements, but the reasoning is
requirement-dependent, and saying so makes the decision auditable. Three
preconditions, all of which must hold before revisiting:

1. **A lawyer-side kind-30008 accept flow is designed and security-reviewed.**
   Without it there is no benefit at all — only cost.
2. **A public badge-artwork URL exists.** Likely falls out of the GCS migration
   for free.
3. **Third-party-client visibility is affirmatively wanted.** This *reverses* the
   closed-federation decision rather than satisfying it, and is a product call,
   not an engineering one.

If all three ever hold, the shape to build is **dual-publish** — NIP-58 for
interoperability, kind 30777 retained as the authoritative revocable
attestation — never a replacement.

## Related

- [`lawyer-badge-architecture.md`](lawyer-badge-architecture.md) — the badge
  system's authoritative design doc; its Nostr Badge Layer section holds the
  decision this document supports.
- [`../nostr/nostr-nips-and-kinds.md`](../nostr/nostr-nips-and-kinds.md) — the
  repo-wide registry of Nostr kinds in use, including why 30777 replaced 10777.
- [`services/nostr_badge.rs`](../../src-rust/src/components/services/nostr_badge.rs)
  — the sole implementation.
