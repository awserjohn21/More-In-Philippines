# Relay Architecture Analysis & Design

**Status:** Design proposal — analysis of the current Nostr surface + a recommended
relay/federation design for the planned social layer (cross-instance lawyer
discovery and multi-homed lawyers). Includes a ready-to-implement interim test
relay setup ([§11](#11-interim-test-relay-stock-strfry)).

**Scope analyzed:** `main` and `teammate-d-dev` branches. Unless noted, findings apply
to both — the Nostr transport layer is identical across them. Differences are
called out in [§6](#6-branch-divergence).

---

## 1. TL;DR

- **There is no relay in this repo today.** Every relay the app touches is a
  public third-party `wss://` endpoint. This is a greenfield build.
- The app already speaks a **wide** slice of the Nostr protocol: profiles (0),
  notes (1), NIP-17 DMs, NIP-59 gift wraps (1059), NIP-52 calendar (3192x),
  NIP-65/NIP-17 relay lists (10002/10050), Blossom media (10063/24242), a full
  **Marmot/NIP-EE MLS group-chat stack** (30443/444/445), plus **three custom
  kinds**: `30777` (lawyer verification badge), `42069` (staff login challenge),
  and `30000` (WebRTC signaling).
- The **lawyer directory** is the social layer's seed: today it is
  `backend API → list of approved npubs → fan-out kind-0 fetch from relays`.
  Federating it is mostly about **who stores/serves those kind-0 + 30777 events
  and how other instances re-verify the attestation**.
- The trust primitive for "this npub is a verified lawyer" is the **server-signed
  kind-30777 attestation**. It is currently bound to a single hardcoded issuer
  npub and `Domain: localhost.test`. **This must become real and per-instance
  before federation means anything.**
- **Recommended production relay:** **khatru** (Go) as a policy-aware "directory
  relay" that gates writes against the existing Postgres of approved npubs and
  serves reads openly, with **strfry** as the scale/federation-sync alternative
  and **nostr-rs-relay** as the stack-homogeneous (Rust) alternative. See
  [§8](#8-relay-recommendation).
- **Interim test relay (ready to implement):** a stock strfry instance, no policy
  layer, on the N100 test box — accepts every MIL - Online kind with zero config
  so the app can be exercised end-to-end before the khatru directory relay is
  built. See [§11](#11-interim-test-relay-stock-strfry).

---

## 2. Complete KIND inventory

Everything the app emits or reads, with file references.

| Kind | Spec | Direction | Where | Purpose |
|------|------|-----------|-------|---------|
| **0** | NIP-01 | publish + read | `Utils/NostrUtilsMan.ts`, `Utils/NostrUtilsExt.ts`, `Utils/NostrUtilsGlobal.ts` (`fetchMetadata`), `Client/Lawyers/lawyers.tsx` | Profile metadata. **The lawyer directory is built entirely from kind-0** fetched per approved npub. |
| **1** | NIP-01 | read | `Feed/events.tsx` | Text-note social feed. |
| **444** | Marmot / NIP-EE | rumor (wrapped as 1059) | `Utils/mlsTransport.ts` | MLS **Welcome**. |
| **445** | Marmot / NIP-EE | publish + read | `Utils/mlsTransport.ts` | MLS **group message**, tagged `#h` = nostr group id. |
| **1059** | NIP-59 | publish + read | `Utils/nostrDmSocket.ts`, `Utils/mlsTransport.ts` | **Gift wrap** — used by *both* NIP-17 DMs and MLS welcomes. |
| **10002** | NIP-65 | publish + read | `Utils/NostrUtils*.ts`, `Utils/NostrUtilsGlobal.ts` (`fetchRelays`) | Relay list metadata. |
| **10050** | NIP-17 | publish + read | `Utils/NostrUtils*.ts`, `Utils/NostrUtilsGlobal.ts` (`fetchDmRelays`) | DM relay list. |
| **10063** | Blossom (BUD-03) | publish + read | `Utils/NostrUtils*.ts`, `Utils/NostrUtilsGlobal.ts` (`fetchServers`) | User media-server list (`server` tags). |
| **30777** | **CUSTOM** (addressable/parameterized-replaceable) | server-signs and server-publishes | `src-rust/.../services/nostr_badge.rs` (`publish_lawyer_badge`), fired from `api/lawyer_onboarding.rs::approve_lawyer` | **MIL - Online lawyer verification badge / attestation.** Server-side only — there is no client-callable signing endpoint. See [§4](#4-the-30777-attestation-the-trust-primitive). |
| **22242** | NIP-42 | sign only (login) | `Client/Auth/CLogin.tsx` | **Client** login challenge event. |
| **24242** | Blossom (BUD-01) | sign only (HTTP auth) | `Utils/NostrUtils*.ts` (`uploadBlossom*`) | Ephemeral upload-auth event, base64 in `Authorization: Nostr` header. **Never published to a relay.** |
| **30000** | **CUSTOM** ⚠️ | publish + read | `Video/VideoConference2.tsx` | WebRTC signaling over Nostr (via NDK). **Collides with NIP-51 "Follow sets" (kind 30000).** Also ships a **hardcoded private key** — see [§7](#7-security-notes). |
| **30443** | Marmot / NIP-EE | publish + read | `Utils/mlsTransport.ts`, `Utils/mlsChatSocket.ts` | MLS **Key Package**. |
| **31922** | NIP-52 | read | `Client/Calendar/NostrCalendar.tsx` | Date-based calendar event. |
| **31923** | NIP-52 | publish + read | `Admin/Calendar/NostrCalendar.tsx` | Time-based calendar event (lawyer availability). `d` = `autodrafter-slot-<id>` for replaceability. |
| **42069** | **CUSTOM** (non-standard) | sign only (login) | `Admin/Auth/login.tsx`, `SuperAdmin/Auth/SuperAdminLogin.tsx`, `Paralegal/Auth/ParalegalLogin.tsx`, `Utils/*SilentAuth.ts` | Login challenge event for **every persona except client**. (The Tech Admin persona and its `TechAdmin/Auth/TechAdminLogin.tsx` login path no longer exist — that role was removed entirely, issue #272/AD-100; Paralegal is the only staff persona alongside Super Admin.) |

## 3. NIPs & specs in play

**Client-side (implemented):** NIP-01, NIP-07 (extension signing), NIP-19
(bech32 npub/nsec), NIP-42 (client login only), NIP-52 (calendar), NIP-59 (gift
wrap), NIP-17 (private DMs, sealed kind-14 inside 1059), NIP-65 (relay lists),
**NIP-EE / Marmot** (full MLS group chat), plus **Blossom BUD-01/03** (media
uploads + server list; Nostr-adjacent, not a NIP).

**Backend (`src-rust`):** `authentication/global_auth.rs::verify_signature`
performs manual NIP-01 serialization → SHA256 → secp256k1 **Schnorr** verify.
Note: it does **not** check `kind` or challenge freshness inside that function;
the login challenge lives in a separate in-memory store.

**Inconsistency to flag:** the **client** logs in with a NIP-42-standard kind
`22242`, but **all staff personas** use the non-standard kind `42069`. The
backend verifies the signature regardless of kind, so this works, but it means
the login event is not a portable NIP-42 auth event for staff. Worth unifying on
`22242` if any relay-level auth (NIP-42 `AUTH`) is ever wanted.

## 4. The 30777 attestation (the trust primitive)

**Historical note:** this section originally described an earlier design where
the server merely *signed* an attestation and handed it back for the **client**
to publish under their own key (`sign_lawyer` / `publishBadge`). That flow is
gone — `authentication/lawyer_auth.rs::sign_lawyer` was deleted. The shipped
implementation is server-signed **and** server-published, with no
client-callable step at all:

1. `approve_lawyer()` (`api/lawyer_onboarding.rs`) is the sole chokepoint —
   fired on Super Admin or Paralegal approval of a lawyer application.
2. It calls `services::nostr_badge::publish_lawyer_badge()`, which builds and
   signs the kind-30777 event with the Host's own operator key
   (`HOST_OPERATOR_NSEC`), not the lawyer's key, and publishes it directly to
   relays — the lawyer's client never sees or handles this event.
3. The event is **addressable/parameterized-replaceable** (kind 30777, NIP-33
   style), keyed by a `d` tag, so a re-issue/reissue replaces rather than
   duplicates.

So "this npub is a verified lawyer" = a **Host-signed, Host-published**
kind-30777 event that attests to the lawyer's metadata — there is no client
signing or publishing step in the current design (the analysis below still
applies to how a *federation* re-verification story would work, just not to
who publishes the event today).

**Implications for federation:** for instance B to trust a lawyer verified by
instance A, B must (a) know A's attestation/issuer public key, and (b)
re-verify the `autodrafter_signature` over the claimed metadata. Today the
issuer is a **single hardcoded npub** and the domain is `localhost.test`.
Before federation:

- Make the issuer key **per-instance** and **published** (e.g. as a well-known
  Nostr event or an HTTP `.well-known` document), so peers can discover and pin
  it.
- Put the **real domain** in the attestation, not `localhost.test`.
- Mirror trust-bearing claims (esp. **jurisdiction**) *into the signed tags*, not
  only kind-0 content — see [§5](#5-metadata-schema-recommendation).

## 5. Metadata schema recommendation

**Decision needed** because the branches disagree (see [§6](#6-branch-divergence)).

**Recommendation: adopt `main`'s superset kind-0 schema (add back `country` and
`registryWebsite`), AND additionally mirror jurisdiction into the signed 30777
attestation.**

Rationale:

- A cross-instance legal-aid directory **must** filter by jurisdiction.
  `country` is the single most valuable cross-instance filter; `registryWebsite`
  gives a verifiable bar-registry link. `teammate-d-dev` currently drops both.
- **kind-0 content is self-published and not signed by your server** — a
  `country` field there is a display hint an attacker could forge. The
  *trust-bearing* copy of jurisdiction must live in the **server-signed 30777
  tags** so it cannot be spoofed cross-instance. Concretely, add to
  `publish_lawyer_badge` (`services/nostr_badge.rs`):
  - `["jurisdiction", "<ISO-3166 country code>"]`
  - (optionally) `["registry", "<registryWebsite>"]`
- Keep the human-facing fields (`display_name`, `about`, `picture`, `banner`,
  `lud16`, `address`, `geohash`, `label`) in kind-0 for rendering.

Action: port `main`'s `PublishMetadataOptions` (with `country` +
`registryWebsite`) back into `teammate-d-dev`, and extend the attestation tags.

## 6. Branch divergence

The Nostr **transport** (kinds, NIPs, relay logic) is identical on `main` and
`teammate-d-dev`. `teammate-d-dev` is ahead on app features (paralegal persona,
escalation widget, calendar overhaul, admin dashboard shell), none of which
change relay traffic — **except one divergence that hits the social layer:**

- **`main`** publishes lawyer kind-0 via a `PublishMetadataOptions` object that
  **includes `country` and `registryWebsite`**.
- **`teammate-d-dev`** reverted to positional args and **dropped `country` and
  `registryWebsite`**.

`main` is currently the more capable branch for federation; `teammate-d-dev` is
behind here. Reconcile per [§5](#5-metadata-schema-recommendation) before
federating.

Also: `paralegalSilentAuth.ts` (kind 42069) is new on `teammate-d-dev`.

## 7. Security notes

- **Hardcoded private key** in `Video/VideoConference2.tsx`
  (`HARD_CODED_PRIVATE_KEY`). All signaling is signed by one shared key. Rotate
  to per-session ephemeral keys before any relay you run stores kind-30000.
- **Kind 30000 collides with NIP-51 Follow sets.** If your relay ever hosts real
  NIP-51 data, move signaling to an ephemeral kind in the 20000–29999 range
  (e.g. 25000) so relays don't persist it and it doesn't clash.
- **Login kind split** (22242 client vs 42069 staff) — see [§3](#3-nips--specs-in-play).
- The backend attestation issuer is a **single hardcoded npub** on
  `localhost.test` — see [§4](#4-the-30777-attestation-the-trust-primitive).

## 8. Relay recommendation

Requirements derived from the inventory — the relay must:

1. Be **spec-compliant** for standard EVENT/REQ/EOSE over kinds 0, 1, 10002,
   10050, 10063, 31922/31923, 1059, 30443, 445.
2. Handle **replaceable / addressable** events (10xxx, 30443, 3192x with `d`-tag
   replacement).
3. Be **gift-wrap safe (1059):** never apply a `since` filter that breaks
   NIP-59's deliberately randomized `created_at` (the client code documents this
   exact hazard in `mlsTransport.ts`).
4. **Accept custom kinds** 30777, 42069, 30000 (a stock relay does; a
   policy-filtered relay must allowlist them).
5. Support a **directory/federation mechanism** — serve this instance's lawyers'
   kind-0 + kind-30777 (+ 3192x availability) to peer instances.

### Options

| Relay | Lang | Strengths | Fit for MIL - Online |
|-------|------|-----------|---------------------|
| **khatru** (fiatjaf) | Go | Framework, not a fixed binary. Trivial custom **write policies**, custom kinds, embeddable app logic, pluggable storage (Postgres/SQLite/LMDB). | **Recommended for production.** Gate writes against the *existing Postgres of approved npubs*; serve a curated verified-lawyer directory; re-verify 30777 on ingest. |
| **strfry** | C++ | Extremely fast, huge scale, **negentropy set-reconciliation** for efficient relay-to-relay sync; write policy via plugin (stdin/stdout). | Best **federation-sync** story, and — run stock, with no policy layer — the fastest way to stand up an **interim test relay** (see [§11](#11-interim-test-relay-stock-strfry)). Custom logic is a plugin, less ergonomic than khatru for the eventual production policy. |
| **nostr-rs-relay** | Rust | Matches the backend stack; SQLite/Postgres; simple, stable. | **Stack-homogeneous** choice. Simplest to operate; least built-in support for custom directory logic (would bolt on separately). |

### Recommended architecture: a policy-aware "directory relay"

Run **one khatru relay per instance** that:

- **Write policy:** accept an event only if its author npub is (a) an approved
  lawyer/staff in Postgres, or (b) a client tied to this instance — reusing the
  data the backend already has. Reject everything else. This keeps the relay
  from becoming an open dumping ground and makes "the events on our relay" a
  trustworthy set by construction.
- **On kind-30777 ingest:** re-verify the `autodrafter_signature` against this
  instance's issuer key; store the `jurisdiction` tag for query.
- **Reads:** open. Peer instances (and your own frontends) subscribe with
  `{ kinds:[0,30777,31923], authors:[...] }` or by jurisdiction.
- **Federation:** each instance subscribes to peer instances' directory relays
  (a small configured peer list, or a shared aggregator relay). On ingesting a
  foreign kind-30777, **re-verify against that peer's published issuer key**
  (pinned per instance) before surfacing the lawyer as "verified." A lawyer is
  **multi-homed** by simply being verified (and thus present) on more than one
  instance's relay; the frontend dedups by npub and shows the union of
  jurisdictions from all attestations it can verify.

This maps cleanly onto what exists: the backend already owns the approved-npub
list, the attestation signer, and the per-lawyer availability. The relay becomes
the *federated read surface* for that data instead of relying on scattered public
relays.

**Note:** this is the target production design. [§11](#11-interim-test-relay-stock-strfry)
covers a much simpler interim relay for exercising the app end-to-end before
this policy layer is built.

## 9. Relay-list consistency (fix while building)

There are **five hardcoded relay lists that disagree** — your own relay must be
added to the right ones or federated data won't appear:

- `NostrUtilsMan.ts`, `NostrUtilsExt.ts`, `States/NostrStates.tsx`:
  damus, snort, primal, `nos.lol`, nostr.band
- `NostrUtilsGlobal.ts`: same **but `nos.lol/` (trailing slash)** — the exact
  "profile updated but didn't persist" bug CLAUDE.md warns about. Normalize it.
- `Client/Lawyers/lawyers.tsx`: a **different 10-relay set** (eden, nostr.wine,
  bitcoiner.social, oxtr.dev, purplerelay, …) — this is the set the **directory
  reads from**, and it only partially overlaps the publish set.
- `Admin/Calendar/NostrCalendar.tsx` (`CALENDAR_PUBLISH_RELAYS`): only damus +
  nostr.band.
- `Video/VideoConference2.tsx`: damus + nostr-pub.wellorder.net.

**Action:** centralize relay config (one module / one env-driven list) and make
sure your instance's directory relay is in **both** the publish path (kind-0,
30777, 31923) **and** the read path in `lawyers.tsx`. The same seven files need
the test relay's address added — see [§11.2](#112-point-the-app-at-it).

## 10. Suggested build order

1. **Reconcile schema** ([§5](#5-metadata-schema-recommendation)): port
   `country`/`registryWebsite` into `teammate-d-dev`; add `jurisdiction` (+ real
   domain, per-instance issuer) to the 30777 attestation in
   `services::nostr_badge::publish_lawyer_badge`.
2. **Centralize relay config** ([§9](#9-relay-list-consistency-fix-while-building))
   and fix the trailing-slash `nos.lol/`.
3. **Stand up the interim strfry test relay** ([§11](#11-interim-test-relay-stock-strfry))
   and run the app's real publish/read flows against it end-to-end.
4. **Stand up a khatru directory relay** with the Postgres-backed write policy;
   point the app's publish + read paths at it (alongside public relays).
5. **Publish the issuer key** (well-known event / `.well-known`) so peers can
   pin it.
6. **Add peer subscription + foreign-attestation re-verification** for the
   cross-instance directory (multi-homed lawyers).
7. **Harden custom kinds:** move kind-30000 signaling off the shared hardcoded
   key and out of the NIP-51 collision range; optionally unify staff login on
   22242.

---

## 11. Interim test relay: stock strfry

**Target hardware:** Intel N100 mini PC, 16GB RAM, Debian headless.
**Relay technology:** strfry (stock, no plugin, no policy layer).
**Purpose:** a working relay that accepts every MIL - Online event kind, so the
app can be exercised end-to-end. No approved-npub gating, no attestation
re-verification — **this is a test surface, not the production directory
relay** from [§8](#8-relay-recommendation).
**Status:** ready to implement.

### 11.0 Scope (read this first)

This plan is deliberately minimal. It gives you one stock strfry relay that
accepts all MIL - Online traffic so you can test the app. It does **not**
implement:

- approved-npub write gating
- kind-30777 attestation re-verification
- the federated directory / multi-homed-lawyer logic

Those belong to the policy-gated relay (khatru, [§8](#8-relay-recommendation))
and are only needed when moving past end-to-end app testing toward real
federation.

Stock strfry accepts arbitrary event kinds by default, so every custom
MIL - Online kind (30777, 42069, 30000, etc.) works with zero extra
configuration.

### 11.1 Setup

**Directory layout:**

```
/srv/nostr/
├── strfry.conf
└── data/          # LMDB store
```

**`docker-compose.yml`:**

```yaml
services:
  relay:
    image: ghcr.io/hoytech/strfry:latest
    container_name: strfry
    restart: unless-stopped
    ports:
      - "7777:7777"
    volumes:
      - ./strfry.conf:/etc/strfry.conf:ro
      - ./data:/app/strfry-db
```

If the prebuilt image isn't available for the box's architecture, build from
[hoytech/strfry](https://github.com/hoytech/strfry) — standard multi-stage
Dockerfile, compiles in seconds on the N100.

**`strfry.conf`:**

```
db = "/app/strfry-db"
relay {
    bind = "0.0.0.0"
    port = 7777
    info {
        name = "autodrafter-test"
        description = "MIL - Online end-to-end test relay"
    }
    maxEventSize = 131072      # headroom for MLS key packages (30443) and gift wraps (1059)
    maxFilterLimit = 1000
}
```

Everything else stays at strfry defaults on purpose (see [§11.3](#113-correctness-notes-these-matter-even-with-no-policy)).

**Bring it up:**

```bash
cd /srv/nostr
docker compose up -d
docker compose logs -f      # confirm it's listening on 7777
```

Reachable at `ws://<minipc-ip>:7777`.

### 11.2 Point the app at it

The MIL - Online codebase has five hardcoded relay lists that disagree (per
[§9](#9-relay-list-consistency-fix-while-building)). For end-to-end testing,
the test relay needs to be in **both** the publish path and the read path, or
events published won't show up when the app reads back.

Files to update (add `ws://<minipc-ip>:7777`):

- `NostrUtilsMan.ts`
- `NostrUtilsExt.ts`
- `States/NostrStates.tsx`
- `NostrUtilsGlobal.ts` — also fix the `nos.lol/` trailing-slash bug here while
  in the file (the "profile updated but didn't persist" hazard from CLAUDE.md)
- `Client/Lawyers/lawyers.tsx` — the directory read set; the relay must be here
  or federated/looked-up lawyers won't appear
- `Admin/Calendar/NostrCalendar.tsx` (`CALENDAR_PUBLISH_RELAYS`)
- `Video/VideoConference2.tsx`

**Better fix if there's time:** centralize relay config into one env-driven
module rather than editing five lists. That removes the whole class of
"list A and list B disagree" bugs, not just this instance.

### 11.3 Correctness notes (these matter even with no policy)

These are not policy — they're about the relay not silently corrupting test
results. Stock strfry already does the right thing on both; the point is don't
"optimize" these away.

1. **Gift-wrap safety (kind 1059).** NIP-59 deliberately randomizes
   `created_at`. Do not add any `since`-based recency filtering or default
   time-window optimization to the relay — it would drop valid gift wraps.
   Stock config does not do this; leave it alone. The client documents this
   exact hazard in `mlsTransport.ts`.
2. **Replaceable / addressable kinds.** strfry handles `d`-tag replacement
   natively — kind 31923 availability slots (`d = autodrafter-slot-<id>`), the
   10xxx list kinds, and 30443. Nothing to configure; just confirming it's
   covered so replaceable events behave correctly during testing.

### 11.4 Smoke test (confirm end-to-end)

1. **Relay is live:** connect any Nostr client to `ws://<minipc-ip>:7777`;
   confirm the NIP-11 info document returns `autodrafter-test`.
2. **Custom kinds accepted:** from the app (or a manual client), publish one of
   each MIL - Online kind — at minimum a kind-0 profile, a 30777 badge, a 31923
   availability slot, and a 1059 gift wrap — and confirm each is stored and
   queryable back.
3. **Replaceable behavior:** publish a 31923 slot, then publish again with the
   same `d`-tag and updated content; confirm the relay returns the newer one
   (old version replaced, not duplicated).
4. **App round-trip:** run the actual MIL - Online flow that publishes then
   reads back (e.g. create a lawyer profile, then load the directory) and
   confirm the data appears, sourced from the test relay.

Success criteria: all four pass. If step 4 fails but 1–3 pass, the problem is
almost certainly a relay-list mismatch from [§11.2](#112-point-the-app-at-it),
not the relay itself.

### 11.5 Logging & housekeeping

- `docker compose logs -f` for live relay activity during test sessions.
- LMDB store lives in `/srv/nostr/data/` — snapshot it for a reset point;
  delete its contents for a clean slate.
- Note anomalies incident-log style, matching the convention used elsewhere in
  this stack.

### 11.6 When to outgrow this

This stock-strfry setup is correct only for end-to-end app testing, where
everything hitting the relay is trusted. Move to the khatru policy-gated
directory relay ([§8](#8-relay-recommendation)) when any of these become true:

- Writes need gating to approved lawyer/staff/client npubs (stop the relay
  being an open dumping ground).
- Kind-30777 attestations need re-verification on ingest (the trust primitive —
  required before any cross-instance trust).
- Federation between Host instances starts (multi-homed lawyers, peer
  issuer-key pinning, foreign-attestation re-verification).

At that point the hard work (attestation re-verification matching
`lawyer_auth.rs` byte-for-byte, Postgres approved-npub wiring) has to be
written regardless of relay choice — khatru just hosts it in-process rather
than in a strfry stdin/stdout plugin. strfry also supports negentropy (NIP-77)
sync natively, so if federation-sync testing comes up before the full policy
relay is ready, this same strfry instance can do relay-to-relay sync
experiments in the meantime.

**App-side security items worth fixing regardless of which relay is run**
(these are app-side, not relay-side — see [§7](#7-security-notes)):

- Hardcoded private key in `Video/VideoConference2.tsx` — rotate to
  per-session ephemeral keys.
- Kind 30000 collides with NIP-51 Follow sets — move WebRTC signaling to an
  ephemeral kind (20000–29999 range) so relays don't persist it and it doesn't
  clash.
- Single hardcoded attestation issuer npub on `localhost.test` — make it
  per-instance and published before federating.

---

*Generated from analysis of `main` and `teammate-d-dev`. Trust the code over this doc
as both branches evolve.*
