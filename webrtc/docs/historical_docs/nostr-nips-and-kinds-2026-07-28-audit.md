> **Superseded.** This dated audit has been replaced by a feature-grouped registry at
> [`webrtc/docs/nostr/nostr-nips-and-kinds.md`](../nostr/nostr-nips-and-kinds.md), which carries
> forward every finding here (including F1–F6 below) reorganized by feature area and kept
> current as new kinds/NIPs are added (e.g. the NIP-51 kind-30000 host-group roster). Kept here
> as a dated snapshot of the original file-by-file audit.

# Nostr NIPs & Event Kinds — System Audit

**Audit date:** 2026-07-28
**Scope:** every Nostr NIP and event kind actually referenced in code (`webrtc/src/**`,
`webrtc/src-rust/**`, `webrtc/mls-wasm/**`). Documentation-only mentions are called out
separately so they aren't mistaken for implemented behaviour.

Two vocabularies are in play and are easy to confuse:

- **NIP** — "Nostr Implementation Possibility", a numbered *spec* (NIP-07 = browser
  signer API, NIP-59 = gift wrap, …). A NIP describes a mechanism.
- **Kind** — the integer in an event's `kind` field, which decides *what the event is*
  and how relays store it. Kind ranges have storage semantics defined by NIP-01:

  | Range | Class | Relay storage rule |
  |---|---|---|
  | `0`, `3`, `10000–19999` | Replaceable | keeps only the newest event per `(pubkey, kind)` |
  | `1000–9999` (and misc. low kinds) | Regular | keeps every event |
  | `20000–29999` | Ephemeral | not stored, forwarded to live subscribers only |
  | `30000–39999` | Addressable (parameterized-replaceable) | keeps newest per `(pubkey, kind, d-tag)` |

  This table is why the badge kind moved from `10777` to `30777` — see
  [Kind 30777](#kind-30777--moreinlaw---online-verified-lawyer-badge-proprietary).

---

## 1. NIPs in use

| NIP | What the spec is | Why MoreInLaw - Online uses it | Primary locations |
|---|---|---|---|
| **NIP-01** | Base protocol: event structure, ids, Schnorr signatures, `REQ`/`EVENT`/`EOSE`, kind ranges | Everything. Server-side signature verification is a hand-rolled NIP-01 implementation (serialize `[0,pubkey,created_at,kind,tags,content]` → SHA-256 → Schnorr verify), which is what makes passwordless login possible | [global_auth.rs:223-260](webrtc/src-rust/src/components/authentication/global_auth.rs#L223-L260) (`verify_signature`), [events.tsx:53](webrtc/src/components/Feed/events.tsx#L53) |
| **NIP-07** | `window.nostr` browser-extension signer API (`getPublicKey`, `signEvent`) | Lets users log in and publish with nos2x/Alby without ever pasting an `nsec` into the app. Every login screen offers it as the preferred path; manual-`nsec` is the fallback | [NostrUtilsExt.ts](webrtc/src/components/Utils/NostrUtilsExt.ts) (the whole file is the NIP-07 branch), [login.tsx](webrtc/src/components/Admin/Auth/login.tsx), [CLogin.tsx](webrtc/src/components/Client/Auth/CLogin.tsx), [useChat.ts:21](webrtc/src/hooks/useChat.ts#L21) |
| **NIP-17** | Private DMs: kind-14 chat rumors, gift-wrapped, delivered to a kind-10050 DM relay list | One of three selectable chat transports (`VITE_CHAT_TRANSPORT=nostr`). Superseded as the *intended* design by MLS/Marmot, but the implementation is still live and selectable | [nostrDmSocket.ts](webrtc/src/components/Utils/nostrDmSocket.ts), [api.ts:44](webrtc/src/config/api.ts#L44), [NostrUtilsGlobal.ts:143](webrtc/src/components/Utils/NostrUtilsGlobal.ts#L143) |
| **NIP-33** | The (now-folded-into-NIP-01) addressable-event convention: `d` tag makes a replaceable event uniquely addressable | Gives each lawyer availability slot a stable identity derived from its Postgres row id, so re-publishing a slot (cancel/edit) *replaces* rather than duplicates | [database_query.rs:452](webrtc/src-rust/src/components/database/database_query.rs#L452), [NostrCalendar.tsx:169-190](webrtc/src/components/Admin/Calendar/NostrCalendar.tsx#L169-L190) |
| **NIP-52** | Calendar events (kinds 31922 date-based / 31923 time-based) | Publishes a lawyer's busy blocks in a standard format so their MoreInLaw - Online schedule interoperates with any NIP-52 calendar client. Postgres stays the source of truth; this is a best-effort mirror | [Admin/Calendar/NostrCalendar.tsx](webrtc/src/components/Admin/Calendar/NostrCalendar.tsx), [Client/Calendar/NostrCalendar.tsx](webrtc/src/components/Client/Calendar/NostrCalendar.tsx) |
| **NIP-59** | Gift wrap: seal a rumor, then wrap it in a kind-1059 event signed by a throwaway key, with a randomized `created_at` | Hides *who is talking to whom* on public relays. Used to deliver MLS welcome invitations and (under the NIP-17 transport) DMs, so relay operators can't build the client↔lawyer social graph | [mlsTransport.ts](webrtc/src/components/Utils/mlsTransport.ts) (`nip59`), [nostrDmSocket.ts](webrtc/src/components/Utils/nostrDmSocket.ts) |
| **NIP-65** | Relay list metadata (kind 10002, "outbox model") | Publishes each user's preferred relays so peers know where to *find* their events, rather than guessing from a hardcoded list | [NostrUtilsExt.ts:100-115](webrtc/src/components/Utils/NostrUtilsExt.ts#L100-L115), [NostrUtilsMan.ts:105](webrtc/src/components/Utils/NostrUtilsMan.ts#L105), [NostrUtilsGlobal.ts:129](webrtc/src/components/Utils/NostrUtilsGlobal.ts#L129) |
| **NIP-EE / Marmot** | Draft spec for MLS (Messaging Layer Security, RFC 9420) over Nostr: key packages, welcomes, group messages | The end-to-end-encrypted 1:1 client↔lawyer chat. Chosen over NIP-17 for forward secrecy and post-compromise security that per-message DM encryption can't give | [mls-wasm/src/lib.rs](webrtc/mls-wasm/src/lib.rs), [mlsTransport.ts](webrtc/src/components/Utils/mlsTransport.ts), [mlsChatSocket.ts](webrtc/src/components/Utils/mlsChatSocket.ts) |
| **Blossom BUD-01/03** | Not a NIP — the Blossom blob-storage spec. Kind 24242 authorization events, kind 10063 server lists | Media/file uploads authenticated by a Nostr signature instead of a bearer token, so the upload endpoint needs no separate account system | [NostrUtilsExt.ts:180,249](webrtc/src/components/Utils/NostrUtilsExt.ts#L249), [NostrUtilsMan.ts:161,221](webrtc/src/components/Utils/NostrUtilsMan.ts#L221) |

### NIPs referenced but *not* implemented

| NIP | Status |
|---|---|
| **NIP-04** | **Removed.** Legacy encrypted DMs. Every remaining mention is a tombstone comment marking what replaced it — the WebSocket+Postgres chat ([chat.rs:1-8](webrtc/src-rust/src/components/websockets/chat.rs#L1-L8), [chatSocket.ts:4-8](webrtc/src/components/Utils/chatSocket.ts#L4-L8)) and the removal of the DM-based lawyer-approval notification ([lawyer_onboarding.rs:185](webrtc/src-rust/src/components/api/lawyer_onboarding.rs#L185)). No NIP-04 code path remains. |
| **NIP-09** | **Not implemented.** Deletion requests (kind 5) are described in [nostr-explainer.md:82](nostr-explainer.md#L82) as background, and [nostr_badge.rs](webrtc/src-rust/src/components/services/nostr_badge.rs) cites NIP-09's advisory-only nature as the *reason* badge revocation uses addressable supersession instead. Nothing publishes a kind-5 event. |
| **NIP-58** | **Deliberately rejected.** Standard badge definitions/awards (kinds 30008/30009/8). [nostr_badge.rs:15-30](webrtc/src-rust/src/components/services/nostr_badge.rs#L15-L30) documents the decision (2026-07-27): the Global Server Directory and lawyer multi-homing are designed to work only between MoreInLaw - Online instances, so a kind third-party clients don't recognize is intentional. |
| **NIP-42** | **Not implemented as such** — but see the [kind 22242 finding](#f1-two-different-login-kinds-for-one-endpoint) below. |

---

## 2. Event kinds in use

### Identity & profile

#### Kind 0 — profile metadata (NIP-01, replaceable)
Display name, bio, picture, address. **This is where lawyer profiles live instead of
Postgres** — the central architectural bet: a lawyer owns their profile data and carries
it between Host instances. Backend serves approved lawyer `npub`s; the frontend then
subscribes to relays for their kind-0 events.

- Publish: [NostrUtilsExt.ts:75](webrtc/src/components/Utils/NostrUtilsExt.ts#L75) (NIP-07), [NostrUtilsMan.ts:82](webrtc/src/components/Utils/NostrUtilsMan.ts#L82) (nsec), [accountCreation.tsx:110](webrtc/src/components/Admin/Auth/signup/accountCreation.tsx#L110)
- Read: [lawyers.tsx:226](webrtc/src/components/Client/Lawyers/lawyers.tsx#L226), [LawyersPreview.tsx:125](webrtc/src/components/Client/Lawyers/LawyersPreview.tsx#L125), [CertificateScreeningPage.tsx:151](webrtc/src/components/Screening/CertificateScreeningPage.tsx#L151), [events.tsx:48](webrtc/src/components/Feed/events.tsx#L48), [NostrUtilsGlobal.ts:66](webrtc/src/components/Utils/NostrUtilsGlobal.ts#L66)

> **Caveat (documented, recurring bug source):** a published kind-0 update is only visible
> if the publishing relay set overlaps the reading relay set. A trailing-slash mismatch
> (`wss://nos.lol/` vs `wss://nos.lol`) is enough to make "profile saved but didn't persist".

#### Kind 1 — short text note (NIP-01, regular)
The Nostr feed: notes tagged `#t` with Philippine-law hashtags, rendered in the in-app
feed. Read-only consumption of the public network — MoreInLaw - Online doesn't publish kind 1.

- [events.tsx:71](webrtc/src/components/Feed/events.tsx#L71)

#### Kind 22242 — client login challenge signature
Client/lawyer login. Backend issues a random 32-char challenge; the client signs an event
whose `content` is that challenge; backend verifies the Schnorr signature against the
claimed pubkey. No password, no private key transmitted.

- [CLogin.tsx:60-70](webrtc/src/components/Client/Auth/CLogin.tsx#L60-L70)

#### Kind 42069 — staff login challenge signature
Identical challenge-response mechanism, different kind, used by every staff persona:

- [login.tsx:89](webrtc/src/components/Admin/Auth/login.tsx#L89) (lawyer/admin), [SuperAdminLogin.tsx:50](webrtc/src/components/SuperAdmin/Auth/SuperAdminLogin.tsx#L50), [ParalegalLogin.tsx:51](webrtc/src/components/Paralegal/Auth/ParalegalLogin.tsx#L51)
- Silent re-auth: [superAdminSilentAuth.ts:38](webrtc/src/components/Utils/superAdminSilentAuth.ts#L38), [paralegalSilentAuth.ts:38](webrtc/src/components/Utils/paralegalSilentAuth.ts#L38)
- **Removed:** `TechAdmin/Auth/TechAdminLogin.tsx` and `Utils/techAdminSilentAuth.ts` no longer exist — the Tech Admin role was removed entirely (issue #272 / AD-100, migration 045). Kind 42069 is still live for the remaining staff personas (Super Admin, Paralegal, and the shared lawyer/admin login) via the paths above.

See [F1](#f1-two-different-login-kinds-for-one-endpoint) and [F2](#f2-the-backend-never-checks-kind) — this pair has findings.

### Relay & server discovery

| Kind | Spec | Purpose | Location |
|---|---|---|---|
| **10002** | NIP-65 | User's general relay list, tags `["r", url]`. Lets peers find their events | [NostrUtilsExt.ts:109](webrtc/src/components/Utils/NostrUtilsExt.ts#L109), [NostrUtilsMan.ts:117](webrtc/src/components/Utils/NostrUtilsMan.ts#L117), read at [NostrUtilsGlobal.ts:129](webrtc/src/components/Utils/NostrUtilsGlobal.ts#L129) |
| **10050** | NIP-17 | DM-specific relay list — where to send this user gift-wrapped messages. Defaults to the same relays as 10002 until there's a reason to split them; readers fall back to 10002 if absent | [NostrUtilsExt.ts:155](webrtc/src/components/Utils/NostrUtilsExt.ts#L155), [NostrUtilsMan.ts:148](webrtc/src/components/Utils/NostrUtilsMan.ts#L148), [NostrStates.tsx:82](webrtc/src/components/States/NostrStates.tsx#L82), read at [NostrUtilsGlobal.ts:143](webrtc/src/components/Utils/NostrUtilsGlobal.ts#L143) |
| **10063** | Blossom BUD-03 | User's preferred media/blob servers | [NostrUtilsExt.ts:180](webrtc/src/components/Utils/NostrUtilsExt.ts#L180), [NostrUtilsMan.ts:173](webrtc/src/components/Utils/NostrUtilsMan.ts#L173), read at [NostrUtilsGlobal.ts:165](webrtc/src/components/Utils/NostrUtilsGlobal.ts#L165) |
| **24242** | Blossom BUD-01 | Short-lived (1 h `expiration`) upload authorization, `["x", <sha256>]` binding it to one exact blob. Base64'd into the HTTP `Authorization` header | [NostrUtilsExt.ts:249](webrtc/src/components/Utils/NostrUtilsExt.ts#L249), [NostrUtilsMan.ts:221](webrtc/src/components/Utils/NostrUtilsMan.ts#L221) |

### MLS / Marmot encrypted chat

The division of labour: [mls-wasm](webrtc/mls-wasm/) (Rust→WASM, built on `mdk-core` +
OpenMLS) does all crypto and emits signed events; [mlsTransport.ts](webrtc/src/components/Utils/mlsTransport.ts)
only moves them over relays and does the gift-wrapping. **The backend sees neither
plaintext nor ciphertext** — it records only that two accounts have a conversation.

| Kind | Role | Why this kind | Location |
|---|---|---|---|
| **30443** | MLS key package | A user's published "you may invite me" credential. Addressable (30000-range) so republishing supersedes the old one per `(pubkey, kind, d)` instead of littering relays | `KIND_KEY_PACKAGE_ADDRESSABLE` [lib.rs:29](webrtc/mls-wasm/src/lib.rs#L29), `KIND_KEY_PACKAGE` [mlsTransport.ts:22](webrtc/src/components/Utils/mlsTransport.ts#L22) |
| **444** | MLS welcome (rumor) | The group invitation. Never published bare — it exists only as an *unsigned rumor* inside a gift wrap, since a bare welcome would reveal the pairing | `KIND_WELCOME` [mlsTransport.ts:23](webrtc/src/components/Utils/mlsTransport.ts#L23), [storage/welcomes.rs:114](webrtc/mls-wasm/src/storage/welcomes.rs#L114) |
| **1059** | NIP-59 gift wrap | Envelope carrying the 444 rumor to the peer, signed by an ephemeral key with randomized `created_at` | `KIND_GIFT_WRAP` [mlsTransport.ts:25](webrtc/src/components/Utils/mlsTransport.ts#L25); also the NIP-17 transport's wire kind, [nostrDmSocket.ts:170](webrtc/src/components/Utils/nostrDmSocket.ts#L170) |
| **445** | MLS group message | The actual encrypted chat traffic, built and signed by `mdk`, tagged `["h", <nostr group id>]` so subscribers filter by group without learning membership | `KIND_GROUP_MESSAGE` [mlsTransport.ts:24](webrtc/src/components/Utils/mlsTransport.ts#L24), [storage/messages.rs:1112](webrtc/mls-wasm/src/storage/messages.rs#L1112) |
| **9** | Inner chat message | The plaintext message rumor *inside* MLS encryption. Never touches a relay in the clear | `KIND_CHAT_MESSAGE` [lib.rs:30,217](webrtc/mls-wasm/src/lib.rs#L30) |

> **Gift-wrap timestamp trap (already cost one debugging cycle, documented at
> [mlsTransport.ts:28-45](webrtc/src/components/Utils/mlsTransport.ts#L28-L45)):** staleness must be
> judged on the *unwrapped rumor's* `created_at`, never the kind-1059 wrapper's. NIP-59
> deliberately back-dates the wrapper by up to ~2 days as anti-correlation defence, so a
> relay-side `since` filter on the wrapper discards fresh welcomes at random.

### Calendar

#### Kinds 31922 / 31923 — NIP-52 calendar events (addressable)
`31922` = date-based, `31923` = time-based. Only 31923 is published; both are read.
Publishes an **anonymized** busy block: time range, title `"Busy"`/`"Cancelled"`, and
nothing else — no client identity, no case text — so the attorney-client relationship
isn't leaked to public relays. `d` tag is `autodrafter-slot-<db row id>`, making
re-publication on cancellation a replacement rather than a duplicate.

- Publish: [Admin/Calendar/NostrCalendar.tsx:189](webrtc/src/components/Admin/Calendar/NostrCalendar.tsx#L189)
- Read: [Admin/Calendar/NostrCalendar.tsx:42](webrtc/src/components/Admin/Calendar/NostrCalendar.tsx#L42), [Client/Calendar/NostrCalendar.tsx:47](webrtc/src/components/Client/Calendar/NostrCalendar.tsx#L47)
- The `d`-tag source id is returned by [database_query.rs:452](webrtc/src-rust/src/components/database/database_query.rs#L452)

### Badges

#### Kind 30777 — MoreInLaw - Online verified-lawyer badge (proprietary)
A **Host-authored attestation**: signed with the per-Host operator key
(`HOST_OPERATOR_NSEC`), subject referenced via `["p", <lawyer hex>]`. The event's own
signature *is* the attestation — which is what makes multi-homing meaningful (Host A's
signature present, Host B's absent is real information). Tags: `d` = lawyer hex,
`p` = lawyer, `["attr","role","lawyer"]`, `["status","active"|"revoked"]`.

Issued server-side only, from the `approve_lawyer()` chokepoint — there is no
client-callable signing endpoint. Best-effort and non-fatal: a relay failure never blocks
approval, and the Postgres `account_badges` row stays authoritative for gating.

- [nostr_badge.rs:60](webrtc/src-rust/src/components/services/nostr_badge.rs#L60), fired from [lawyer_onboarding.rs:183](webrtc/src-rust/src/components/api/lawyer_onboarding.rs#L183)

**Why 30777 and not 10777** (fixed 2026-07-27, and the single most instructive kind
decision in the codebase): `10777` sits in the replaceable range, where relays keep one
event per `(pubkey, kind)`. Every lawyer badge shares one author (the Host operator key)
and one kind — so under `10777` each Host could hold **at most one live lawyer badge**,
and approving a second lawyer would silently evict the first's attestation. `30777` is
addressable, keyed on `(pubkey, kind, d)`, so the `d`-tagged lawyer hex gives every
`(Host, lawyer)` pair its own slot. Being addressable also gives revocation teeth:
republishing to the same coordinate *supersedes* the prior event on conforming relays, so
`["status","revoked"]` is readable current state rather than an absence you have to trust.

### WebRTC signaling

#### Kind 30000 — room signaling
Carries WebRTC offer/answer/ICE payloads as JSON, tagged `["room", <id>]`, in an
experimental Nostr-relay-based alternative to the PeerJS signaling server.

- `SIGNAL_KIND` [VideoConference2.tsx:20](webrtc/src/components/Video/VideoConference2.tsx#L20)

See [F3](#f3-kind-30000-collides-with-nip-51-and-is-the-wrong-range-for-signaling).

---

## 3. Audit findings

Ordered by how much they'd matter if acted on. None is currently breaking production
behaviour; all are correctness/consistency debt worth recording.

### F1. Two different login kinds for one endpoint
Clients sign kind **22242** ([CLogin.tsx:65](webrtc/src/components/Client/Auth/CLogin.tsx#L65)); all four
staff logins sign kind **42069**. Both hit the same `POST /api/login/verify` and the same
`verify_signature`. Neither number is justified in code.

Notably, **22242 is NIP-42's client-authentication kind** — but this usage doesn't follow
NIP-42 (no relay `AUTH` message, no `relay`/`challenge` tags; the challenge is in
`content`). So the app both (a) borrows a standard kind for a non-standard purpose and
(b) uses an arbitrary `42069` for the identical purpose elsewhere. Either would be
defensible alone; having both is not. `27235`-style (NIP-98 HTTP auth) or one consistent
app-specific kind would be the coherent choices.

### F2. The backend never checks `kind`
`verify_signature` includes `event.kind` in the serialization it hashes — correctly, per
NIP-01 — but **never asserts what the kind is**
([global_auth.rs:227-250](webrtc/src-rust/src/components/authentication/global_auth.rs#L227-L250)); it only
logs it. Any validly-signed event whose `content` equals the issued challenge
authenticates.

Practical impact is limited because the challenge is server-issued, single-use, and
32 random chars — a user can't be tricked into signing it via an unrelated flow. But
pinning the kind is free defence-in-depth against cross-protocol signature reuse, and it
would also force F1 to be resolved.

### F3. Kind 30000 collides with NIP-51 and is the wrong range for signaling
`SIGNAL_KIND = 30000` is commented "custom kind for signaling", but **30000 is NIP-51's
"Follow sets"** — a real, widely-implemented kind. Worse, 30000 is *addressable*: relays
key on `(pubkey, kind, d)`, and these events carry no `d` tag, so every signal from one
pubkey overwrites the previous one. Signaling is inherently transient many-messages
traffic; the **ephemeral 20000–29999 range** is what it should use. As
`VideoConference2.tsx` appears to be the experimental alternative to PeerJS rather than
the shipped path, this is latent rather than active — but it would not work reliably if
switched on.

### F4. Stale kind-10777 references in comments and docs
The badge kind is `30777` in code, but `10777` survives in comments and docs that read as
current: [faceVerification.tsx:86](webrtc/src/components/Admin/Auth/signup/faceVerification.tsx#L86),
[accountCreation.tsx:104](webrtc/src/components/Admin/Auth/signup/accountCreation.tsx#L104),
[NostrUtilsMan.ts:96](webrtc/src/components/Utils/NostrUtilsMan.ts#L96),
[lawyer_auth.rs:578](webrtc/src-rust/src/components/authentication/lawyer_auth.rs#L578),
[affidavit_of_lawyer_flow.md:91](../screening/affidavit_of_lawyer_flow.md#L91),
[CODEBASE.md:283,292](../historical_docs/CODEBASE.md#L283), [nostr-explainer.md:76](nostr-explainer.md#L76).
`affidavit_of_lawyer_flow.md` and `CODEBASE.md` are the misleading ones — they describe a
client-callable `POST /api/badge` returning a kind-10777 badge, an endpoint and kind that
both no longer exist. (`nostr_badge.rs`'s own mentions of 10777 are the deliberate
historical rationale and should stay.)

### F5. NIP-17's kind 14 is never named
The NIP-17 transport delegates rumor construction to `nip17.wrapManyEvents`
([nostrDmSocket.ts](webrtc/src/components/Utils/nostrDmSocket.ts)), so the inner chat kind (**14**) never
appears in our source. Correct, but it means a reader auditing "what kinds does this app
emit?" by grep will miss it. Recorded here rather than changed.

### F6. Three chat transports coexist
`VITE_CHAT_TRANSPORT` selects between WebSocket+Postgres (default), NIP-17
(kinds 1059/14), and MLS (kinds 30443/444/1059/445/9) —
[api.ts:42-53](webrtc/src/config/api.ts#L42-L53), [useChat.ts:275-279](webrtc/src/hooks/useChat.ts#L275-L279).
Not a defect; noted because the security properties differ sharply and any statement about
"the chat" is transport-dependent:

| Transport | Encryption | Can the platform read messages? |
|---|---|---|
| `websocket` (default) | AES-256-GCM at rest, server holds the key | **Yes** — by design, for compliance/audit export |
| `nostr` | NIP-17 gift-wrapped, per-message | No |
| `mls` | MLS/RFC 9420, forward secrecy + PCS | No |

Also worth noting: both Nostr transports require an `nsec`-based login and are unavailable
to NIP-07 extension users, since gift-wrapping and MLS both need raw key access that the
NIP-07 signer API doesn't expose.

---

## 4. Quick reference

| Kind | Class | Name | Direction | Spec |
|---|---|---|---|---|
| 0 | Replaceable | Profile metadata | publish + read | NIP-01 |
| 1 | Regular | Text note (feed) | read only | NIP-01 |
| 9 | Regular | MLS inner chat message | never on relay | NIP-EE |
| 444 | Regular | MLS welcome rumor | never bare (wrapped) | NIP-EE |
| 445 | Regular | MLS group message | publish + read | NIP-EE |
| 1059 | Regular | Gift wrap | publish + read | NIP-59 |
| 10002 | Replaceable | Relay list | publish + read | NIP-65 |
| 10050 | Replaceable | DM relay list | publish + read | NIP-17 |
| 10063 | Replaceable | Blossom server list | publish + read | BUD-03 |
| 22242 | Ephemeral | Client login challenge | sign → backend | app-specific (collides with NIP-42) |
| 24242 | Ephemeral | Blossom upload auth | sign → HTTP header | BUD-01 |
| 30000 | Addressable | WebRTC signaling (experimental) | publish + read | app-specific (collides with NIP-51) |
| 30443 | Addressable | MLS key package | publish + read | NIP-EE |
| 30777 | Addressable | Verified-lawyer badge | publish (server only) | proprietary |
| 31922 | Addressable | Calendar event, date-based | read only | NIP-52 |
| 31923 | Addressable | Calendar event, time-based | publish + read | NIP-52 |
| 42069 | Regular | Staff login challenge | sign → backend | app-specific |

### Related documents

- [nostr-explainer.md](nostr-explainer.md) — plain-language intro (contains stale 10777, see F4)
- [lawyer-badge-architecture.md](../badges/lawyer-badge-architecture.md) — full badge spec incl. privacy assessment
- [mls-chat-architecture.md](../chat/mls-chat-architecture.md) — MLS design and known gaps
- [chat-architecture-decision.md](../chat/chat-architecture-decision.md) → [chat-marmot-decision.md](../chat/chat-marmot-decision.md) — NIP-04 → NIP-17 → MLS pivot history
- [NOSTR_INTEGRATIONS.md](NOSTR_INTEGRATIONS.md) — integration notes
