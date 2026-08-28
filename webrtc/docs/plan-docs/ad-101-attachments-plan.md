# AD-101 — Encrypted File Attachments for MLS Chat via Blossom

## Context

The 1:1 client↔lawyer chat (`LawyerMessages.tsx`, MLS/Marmot over Nostr relays) is
text-only today. Management wants file attachments routed through Blossom.

Decisions so far:

- **Scope is the MLS 1:1 chat only.** The in-room `ChatSidebar`, the NIP-17 DM transport,
  and the other five media call sites are untouched.
- **We will run our own private Blossom server**, Buzz-style, fronting a GCS bucket.
  Management named two candidates (blossom.nostr.build, nostrnative/bloom); **neither is
  viable**, for concrete reasons, and Phase 5 sets out what to run instead.
- **Decided, post-M1: any user may additionally nominate their own Blossom server**,
  Primal-style, as a settings-screen option layered on top of the Buzz-style default above.
  Every attachment sent through a nominated server is still **pull-mirrored** into our own GCS
  bucket by our own backend, so retention, the six-month lifecycle, and (for our copy) the
  conversation-scoped read check apply uniformly regardless of which server a user picked.
  **Phase 6** below is this decision, worked through to an implementation design; it does not
  change Phases 1–5, it adds to them. Full feasibility writeup, options considered, and the
  pros/cons management weighed: `webrtc/docs/chat-attachments/chat-attachments-blossom-server-choice.md`.

**The key structural point: the client work does not depend on that decision.** A Blossom
server is a Blossom server; Phases 1–4 below target BUD-01/02/11 over HTTP and are identical
whether we run `blossom-server`, vendor Buzz's media crate, or build the endpoints into our
own Actix backend. Only Phase 5 changes. So Phases 1–4 can start now and are not blocked on
either the server choice or the pending GCS credentials.

**Target architecture, per management:** the Nostr relays and Postgres will also be hosted on
GCP (a later migration, not this work). Our private Blossom server writes to the GCS bucket on
an authenticated `PUT /upload`; the receiving client then retrieves that blob for decryption.

**Superseded note, kept for the record:** an earlier pass of this plan reasoned that GET could
stay unauthenticated, since BUD-01's default posture is exactly that, and confidentiality would
still hold because we encrypt before upload — an unauthenticated reader who somehow learns a
hash gets nothing usable. That's true, but it stops at content confidentiality; it does nothing
about metadata (existence, size, upload time). **The Threat Model and M5 below correct this**:
because we run our own server, GET is authenticated too, and scoped to the two parties in the
conversation — the option that actually matches this repo's error-handling and audit-logging
conventions, and stronger than the `block/buzz` reference architecture, which authenticates GET
but only checks relay-wide membership. Buzz also stores media in **plaintext** and thumbnails
server-side, so it must lean on auth-on-GET for confidentiality, not just metadata hygiene —
ours doesn't need to, but does it anyway as defense in depth.

One implementation detail follows from this and is easy to get wrong: **serve GETs through
the Blossom server, do not expose the GCS bucket or hand out public object URLs.** Blossom
servers typically offer a "redirect straight to object storage" mode for egress savings;
taking it would put blob delivery outside anything we control or log. Proxying keeps an
access log, keeps revocation possible, and keeps the bucket private. The residual exposure is
metadata, covered in "Threat model" below.

**On mirroring, since it came up:** BUD-04 `PUT /mirror` is a request *to* the storing
server — "go fetch this blob from that URL and keep a copy." Mirroring across public and
user-hosted servers works today and is its intended use, and our own server can be a mirror
target too. But once we have a private GCS-backed server, **mirroring to third-party servers
is something to deliberately turn off, not on** — every mirror is a copy of privileged
material outside our retention control (see "Threat model"). It stays available as an
internal redundancy mechanism between servers we operate.

> **Superseded by Phase 6 — direction matters here, not "mirroring" as a whole.** This
> paragraph is still correct about *outbound* mirroring (us pushing a copy of a blob out to
> some third-party server) — that stays off. What changed is that mirroring became a core,
> load-bearing mechanism in the *other* direction: our own backend now *pulls* a copy from a
> user-nominated server into our own bucket, on every send, once a user has one configured
> (Phase 6, M8, and M5's `PUT /media/mirror`). Read this paragraph as "we never push copies
> out," not "mirroring is unused" — the latter is no longer true.

### What already exists (verified, not assumed)

Most of the stack is already in place — this is mostly wiring, not new invention.

- **Blossom upload is already implemented and is the current default** for every media call
  site: [`mediaUpload.ts:11`](webrtc/src/components/Utils/mediaUpload.ts#L11)
  `uploadMedia(file)` dispatches to
  [`uploadBlossomExt`](webrtc/src/components/Utils/NostrUtilsExt.ts#L214) (NIP-07) or
  [`uploadBlossom`](webrtc/src/components/Utils/NostrUtilsMan.ts#L190) (nsec). Both mint a
  kind-24242 auth event (`t=upload`, `x=<sha256>`, `expiration`), base64 it into
  `Authorization: Nostr …`, and `PUT {server}/upload`.
- Server list is user-configurable (kind-10063, BUD-03) via
  [`Servers.tsx`](webrtc/src/components/ProfileSettings/components/Servers.tsx), read by
  [`getServers()`](webrtc/src/components/Utils/NostrUtilsGlobal.ts#L21), defaulting to
  `https://blossom.primal.net`.
- **Marmot has an adopted spec for exactly this feature** — `encrypted-media`, formerly
  MIP-04: encrypt client-side with ChaCha20-Poly1305 under a key derived from the MLS group
  exporter secret, upload the ciphertext to Blossom, reference it from an `imeta` tag on the
  kind-9 chat message. Integrity rests on hash + AEAD verification, so a hostile server can
  withhold but cannot substitute content.
- **`mdk-core` 0.8 already implements that spec**, behind the non-default `mip04` feature
  (`src/encrypted_media/`): `encrypt_for_upload`, `decrypt_from_download`,
  `create_imeta_tag`, `parse_imeta_tag`, EXIF stripping, MIME sniffing against file bytes,
  decompression-bomb limits, thumbhash, and epoch-hinted decryption. Enabling `mip04`
  **adds zero new dependencies** — `chacha20poly1305`, `hkdf`, `image`, `blurhash`,
  `fast-thumbhash` are already unconditional deps of `mdk-core` and already compile to
  wasm32 in our build today.
- **Our vendored storage layer is already MIP-04-ready.** `mls-wasm/src/storage/` persists
  `group_mip04_exporter_secrets` in the snapshot
  ([`persist.rs:103`](webrtc/mls-wasm/src/storage/persist.rs#L103)) and implements
  `find_message_epoch_by_tag_content`
  ([`messages.rs:308`](webrtc/mls-wasm/src/storage/messages.rs#L308)) — the epoch-hint
  lookup MIP-04 decryption needs so old attachments still decrypt after epoch rotation.
  Nobody has to write the persistence half.

- **The GCS storage layer already exists and is now configured with live credentials.**
  `main` (merged into `teammate-d-dev`) added
  [`services/storage.rs`](webrtc/src-rust/src/components/services/storage.rs), already used by
  `api/aws.rs`: `build_client()`, `media_bucket()`, `document_bucket()`, `public_url()`. It does
  **exactly** the GCS-interop configuration this plan had specified from scratch — custom
  `endpoint_url` plus `force_path_style(true)` plus static HMAC credentials — selected purely by
  env var, with AWS as the fallback. `webrtc/.env` now carries real values: endpoint
  `https://storage.googleapis.com`, region `asia-southeast1`, a `GOOG…` HMAC key, and
  **a bucket already provisioned for this feature — `STORAGE_MESSAGING_BUCKET=autovisiondrafter-messaging-001`,
  commented "use this one for messaging file uploads."** Note the name spans both products
  (`autovisiondrafter`), consistent with web and VD sharing one messaging bucket.
- **House policy already mandates our design choice.** `CLAUDE.md` on main now states:
  *"Sensitive documents (pro-bono proof, screening evidence, payment proof, lawyer ID/affidavit
  verification) always go through this S3-compatible storage layer — the user-facing Blossom/S3
  toggle (`Servers.tsx`) only controls profile picture/banner storage, never these."* This plan
  independently concluded that chat attachments must not use the user-editable `getServers()`
  list; that is now pre-existing policy rather than a judgment call, and `services/storage.rs` is
  the canonical mechanism to reuse rather than a new abstraction to invent.
- **There is a house storage design doc**:
  [`mil-online-storage-architecture.md`](../storage/mil-online-storage-architecture.md) plus
  `../storage/mil-online-storage-map.png`. It routes private uploads to our own GCS and public,
  non-sensitive media (profile pictures) to Blossom — consistent with this plan. Its "Problem B"
  is the same concern as our threat model, and our design happens to answer it; see
  "Alignment with the house storage design" below.

So the work is: turn on `mip04`, surface four new wasm calls, widen the string-only
send/receive seams to carry attachments, add an attach button plus a renderer, and put Blossom
endpoints on top of the storage layer that already exists.

---

## Implementation

### Phase 1 — `mls-wasm` (Rust → WASM)

`webrtc/mls-wasm/Cargo.toml`: `mdk-core = { version = "0.8", features = ["mip04"] }`.

[`mls-wasm/src/lib.rs`](webrtc/mls-wasm/src/lib.rs) — four changes:

1. **Widen `create_message`** ([`:214`](webrtc/mls-wasm/src/lib.rs#L214)) to
   `create_message(&self, mls_group_id: &str, text: &str, tags_json: &str)`. Today it builds
   `EventBuilder::new(Kind::Custom(9), text).build(pubkey)` with no tags at all; add
   `.tags(Tags::parse(...))` from `tags_json` (`"[]"` for a plain text message). Note the
   third arg of `mdk.create_message` is *outer*-event tags — `imeta` belongs on the inner
   rumor, per mdk's own `store_imeta_message` test helper.
2. **Stop dropping tags on read.** `process_message`
   ([`:229`](webrtc/mls-wasm/src/lib.rs#L229)) and `get_messages`
   ([`:281`](webrtc/mls-wasm/src/lib.rs#L281)) currently emit only
   `{id, sender, content, createdAt}`. Add `tags` so `imeta` survives both the live path and
   history replay.
3. **New `#[wasm_bindgen] struct EncryptedAttachment`** wrapping mdk's
   `EncryptedMediaUpload`, with getters `ciphertext() -> Vec<u8>` (crosses as a `Uint8Array`),
   `ciphertextSha256() -> String`, and `metaJson() -> String`. Produced by a new
   `encryptAttachment(mls_group_id, bytes: &[u8], mime: &str, filename: &str)` calling
   `self.mdk.media_manager(group_id).encrypt_for_upload_with_options(...)`.
   **Corrected during implementation, and this is the shipped shape:** the `imetaTag(url:
   &str) -> String` method lives on `MlsEngine`, not on `EncryptedAttachment` as originally
   planned here. `create_imeta_tag` needs a live `&MDK` reference, which `EncryptedAttachment`
   doesn't hold; putting it there would have meant hand-rolling the tag fields separately from
   mdk's own formatter (a real risk of wire-format drift, and exactly what the ground rule
   above warns against). Call it as `engine.imetaTag(mlsGroupId, attachment, url)`.
   Pass `MediaProcessingOptions { sanitize_exif: true, generate_blurhash: false,
   generate_thumbhash: true, max_file_size: Some(ATTACHMENT_MAX_BYTES), ..default() }` —
   **`generate_blurhash` must be off**: mdk 0.8 still emits it for migration compatibility,
   but the current Marmot spec forbids it in v2 precisely because a blurhash leaks the
   plaintext's appearance.
4. **New `decryptAttachment(mls_group_id, imeta_tag_json, ciphertext: &[u8]) -> Vec<u8>`** —
   `parse_imeta_tag` then `decrypt_from_download`, which verifies the AEAD tag and the
   plaintext SHA-256.

Then `npm run build:mls`, and mirror the new surface into the Jest mock
`webrtc/src/test/mlsWasmMock.ts` (jsdom can't load the real wasm glue).

**Wire format note:** mdk 0.8 emits the MIP-04-era `imeta` field names
(`url`/`m`/`filename`/`x`/`n`/`v mip04-v2`), not the newer respec'd
`locator`/`ciphertext_sha256`/`nonce` names. Since both ends are our own clients, follow mdk
— do not hand-roll the newer names. Revisit if we ever interoperate with another Marmot app.

### Phase 2 — Blossom upload/download for encrypted blobs

New `webrtc/src/components/Utils/blossomBlob.ts`. First **extract the duplicated
auth-event builder**: `uploadBlossom` and `uploadBlossomExt` are near-identical copies
today. Factor out `buildBlossomAuth(verb, shaHex, serverUrl, signFn)` and have all three
call sites use it, then add:

- `uploadEncryptedBlob(bytes: Uint8Array, server: string): Promise<string>` — `t=upload`,
  `x=<sha256 of ciphertext>`, `Content-Type: application/octet-stream`. Two things the
  existing helpers get wrong for this use:
  - **Set the `server` tag.** BUD-11 warns verbatim that a token without one is valid on
    *any* Blossom server that accepts it. Value is a lowercase domain, not a full URL.
  - **Don't leak the filename.** The existing helpers put `Upload ${file.name}` in the auth
    event's `content`, which would hand the plaintext filename to the server for a file
    whose whole point is that the server learns nothing. Use a fixed string.
- `fetchEncryptedBlob(url: string, server: string): Promise<Uint8Array>` — mints a `t=get`
  auth event (harmless on servers that ignore it, required by hardened ones) and fetches via
  `fetch`, not an `<img src>`. Browsers do not attach custom headers to `<img>`/`<video>`
  requests; that is exactly the bug block/buzz hit (their issue #3241). Decrypt, then render
  from a `URL.createObjectURL` blob URL and `revokeObjectURL` on unmount.

**Chat attachments upload to our server, not to the user's configured list.** This is the one
place the chat path must diverge from the existing `uploadMedia()` behaviour. `getServers()`
returns a *user-editable* list (`Servers.tsx` lets anyone add an arbitrary host, warning that
"Blossom servers are not monitored by Auto Drafter"), which is fine for a profile picture and
unacceptable for privileged client documents — a user could silently route them to a
third-party host. So chat uploads target a **fixed, config-supplied** server, and
`getServers()` is left alone for the other call sites. Add `CHAT_BLOSSOM_URL` to
[`config/api.ts`](webrtc/src/config/api.ts) using the existing `readEnv` +
`trimTrailingSlash` helpers there (same shape as the neighbouring `CHAT_TRANSPORT`), plus
`VITE_CHAT_BLOSSOM_URL` in `.env.example`.

Fetch, by contrast, should still try the `imeta` `url` first and then fall back to
`{our-server}/{sha256}` — the ordered-fallback shape BUD-03 prescribes, minus the user list.
Content addressing makes fallback safe: the hash plus the AEAD authenticate the bytes, so a
wrong or hostile server can withhold but never substitute.

**Superseded by the Phase 6 decision — do not build this as described.** This paragraph
originally proposed a client-side `mirrorEncryptedBlob(url, targetServer)` calling BUD-04
directly against a third-party server, built but left unused. Phase 6 settled on a different
shape: the client never calls BUD-04 on any server directly. Instead, when a user has a
nominated server (M8), the client calls **our own backend's** `PUT /media/mirror` (M5) with the
nominated server's URL, and our backend performs the BUD-04 pull. So M2 has no mirror code of
its own to write — see M8's notes for the actual mechanism.

Never route these through `PUT /media` (BUD-05) — the server rewrites the bytes, which
changes the hash and destroys the AEAD.

### Phase 3 — plumb attachments through the transport seams

- [`chatSocket.ts:15`](webrtc/src/components/Utils/chatSocket.ts#L15) — add
  `attachments?: ChatAttachment[]` to `ChatMessage`, plus the `ChatAttachment` type
  (`{url, mime, filename, plaintextSha256, imetaTagJson, dim?, thumbhash?}`). This is a
  plaintext-content commitment (the MIP-04 `x` tag), not a hash of the ciphertext — despite the
  field name suggested earlier in this doc's own drafting. This is
  additive, so the WebSocket and NIP-17 transports keep compiling and
  [`chatCache.ts`](webrtc/src/components/Utils/chatCache.ts) caches it with no change (it
  stores whole `ChatMessage` objects).
- [`mlsChatSocket.ts`](webrtc/src/components/Utils/mlsChatSocket.ts) — `send(body,
  attachments?)`; change `pending: string[]` ([`:66`](webrtc/src/components/Utils/mlsChatSocket.ts#L66))
  to a structured queue so pre-handshake sends don't drop attachments; `publish`
  ([`:370`](webrtc/src/components/Utils/mlsChatSocket.ts#L370)) passes the `imeta` tags into
  `createMessage`; `toChatMessage` ([`:360`](webrtc/src/components/Utils/mlsChatSocket.ts#L360))
  parses `m.tags` back into `attachments`.
- [`useChat.ts:291`](webrtc/src/hooks/useChat.ts#L291) — `sendMessage(body, attachments?)`.
  **Fix the optimistic reconciliation** at
  [`:136`](webrtc/src/hooks/useChat.ts#L136), which matches a pending send to its echo by
  `body` string equality. Attachment-only messages have an empty body and would all collide;
  match on body **plus** the first attachment's `plaintextSha256` (a content commitment, not a ciphertext hash — see the note in Phase 3).

The upload happens in the UI layer *before* `sendMessage`, so a failed upload never produces
a message referencing a blob that isn't there.

### Phase 4 — UI

Two reusable components under `webrtc/src/components/Chat/` — worth extracting rather than
inlining, since the repo has 11 hand-rolled `<input type="file">` sites and no shared picker:

- `AttachmentPicker.tsx` — attach button + hidden file input, client-side type/size
  validation, per-file `queued → encrypting → uploading → done | failed` state with retry.
- `AttachmentBubble.tsx` — fetch-decrypt-render. Inline preview for images (thumbhash
  placeholder while loading), a filename/size chip with a download action for everything
  else, and an explicit failed state for "blob gone from server," which is a normal outcome
  with third-party retention.

Mount in [`LawyerMessages.tsx`](webrtc/src/components/Admin/Messages/LawyerMessages.tsx)
(compose box at `:534-551`, bubble render at `:462`) and the client-side chat drawer in
[`calendar.tsx`](webrtc/src/components/Client/Calendar/calendar.tsx) (render at `:1334`).

### Phase 5 — the private Blossom server

**Decided: option 8 — our Actix backend becomes the Blossom server.** No third-party media
server is being deployed.

> **➡️ The only section you need to execute is [5a](#5a-the-build-out-chosen--blossom-endpoints-in-the-actix-backend).**
> Everything between here and there is record-keeping: the option comparison that led to this
> decision, and **5e–5g**, which specify the runner-up (`blossom-server`) purely so a pivot under
> schedule pressure would need no re-planning. 5a sits after them because the comparison reads
> better as the lead-in; jump straight to it if you're implementing.

> **What "a Blossom server" actually means.** It is a *role*, not a product to install. The
> spec defines a handful of ordinary HTTP endpoints — `PUT /upload` (raw bytes, authorized by a
> signed kind-24242 Nostr event in the `Authorization` header), `GET /<sha256>`, and a
> `HEAD /upload` preflight. Anything that answers those correctly **is** a Blossom server.
>
> So option 8 involves **no third-party Blossom server at all**: we add those routes to the
> Actix service that already serves `/api/login/verify_unified`, `/api/tickets` and the rest,
> and it becomes the Blossom server in the same way it is already a REST API server. No new
> process, no new runtime, no new datastore.
>
> **This is exactly what Buzz does** — the architecture management pointed at. Buzz doesn't
> install a Blossom server either; `buzz-media` implements the endpoints inside its own axum
> service and writes bytes to S3/MinIO. Option 8 is the same design with `actix` where they
> have `axum`, and GCS where they have S3.
>
> ```text
> browser ──PUT /media/upload (kind-24242 auth)──► our Actix backend ──► GCS bucket
>         ◄──GET /blossom/<sha256>──────────────────  (= the Blossom server)
> ```
>
> Options 1–7 are all "run someone else's program in that role" — a Deno service, a PHP app, a
> desktop app. Option 8 is "play the role ourselves," which is the only way the uploader can be
> checked against our `users` table.

Naming, because two repos are confusingly close:
[`hzrd149/blossom`](https://github.com/hzrd149/blossom) is the BUD-01…BUD-12 **specification**
(nothing to run); [`hzrd149/blossom-server`](https://github.com/hzrd149/blossom-server) is one
**implementation** by the same author. We conform to the spec under every option below.

Two requirements do most of the filtering: **(1)** blobs must land in *our* GCS bucket, and
**(2)** only *our* users may upload — otherwise it's an open write endpoint into that bucket.

| # | Option | Stack | Our GCS bucket | Restrict upload to our users | Verdict |
|---|---|---|---|---|---|
| 1 | blossom.nostr.build | hosted SaaS | ❌ their storage | n/a | ✗ fails (1) |
| 2 | nostrbuild/nostr.build (FOSS) | PHP + MySQL | ✅ configurable S3 endpoint | via its own accounts | ✗ wrong stack, huge |
| 3 | nostrnative/bloom | Tauri desktop/mobile app | ❌ local FS only | n/a | ✗ not a server |
| 4 | v0l/route96 | Rust + MySQL | ❌ local FS only | ✅ pubkey allowlist | ✗ no S3, **no license** |
| 5 | hzrd149/blossom-server | Deno 2 + Hono + libSQL | ✅ `backend: s3` | ⚠️ static YAML pubkey list | ◐ viable + edge gate |
| 6 | Deploy all of block/buzz | Rust, 30 crates | ✅ S3/MinIO | ✅ its own membership | ✗ enormous |
| 7 | Vendor `buzz-media` crate | Rust (axum) | ✅ `s3_endpoint` | build it | ◐ viable |
| 8 | Implement BUDs in our Actix backend | Rust (existing) | ✅ `aws-sdk-s3` already a dep | ✅ query `users` | ✓ recommended |

**Pros and cons, in detail:**

**1. blossom.nostr.build (hosted).** *Pro:* zero infrastructure work, running today, mature
operator. *Con:* it is someone else's storage, so it fails the requirement that started this;
privileged client documents sit with a third party under their retention and subpoena exposure;
no ability to apply GCS lifecycle policy for destruction obligations. Effectively the
"public server" option with an invoice attached.

**2. nostrbuild/nostr.build (the FOSS source behind it).** *Pro:* genuinely self-hostable, MIT,
actively maintained (⭐83), has real Blossom routes (`api/v2/routes_blossom.php`) and a
configurable-endpoint S3 layer (`libs/S3Service.class.php` — they run it on Cloudflare R2, so
GCS works). *Con:* it's an entire consumer media-hosting product — accounts, billing, image
catalogs, Cloudflare webhooks, PhotoDNA/CSAM reporting — on a PHP + MySQL stack we run nowhere
else in this repo. Enormous attack and maintenance surface for one endpoint, and nobody on the
team would own PHP.

**3. nostrnative/bloom.** *Pro:* clean BUD-00…BUD-10 coverage, bundles a relay too. *Con:* it
isn't server software. Its own README calls it "a media server *in your pocket*" — a Tauri
desktop/mobile app whose storage layer (`src-tauri/src/storage.rs`) is the local filesystem; a
code search for `s3` across the repo returns nothing. ⭐4, first commit Feb 2026. Not
deployable as infrastructure.

**4. v0l/route96.** *Pro:* Rust, mature feature set — quotas, EXIF stripping, retention sweeps,
NIP-56 reports, pubkey allowlist (including a hot-reloaded file, which would actually solve our
allowlist problem). *Con:* `storage_dir` is local filesystem with no S3 path, so GCS would mean
gcsfuse or writing a backend; requires MySQL; and it ships **with no license file at all**,
which is disqualifying for a proprietary product.

**5. hzrd149/blossom-server.** *Pro:* the best off-the-shelf fit — MIT, ⭐73, actively pushed,
Docker + compose ready, and `storage.backend: s3` takes an arbitrary `endpoint` with a
path-style SigV4 client, which is exactly what the GCS XML API wants. Its defaults already
match our threat model (`list.enabled: false`, `media.enabled: false`,
`upload.requireAuth: true`). Fastest credible path to a private server. *Con:* three real
costs — a **Deno runtime** nobody here operates; a **second datastore** (libSQL/SQLite) holding
blob ownership, to provision, back up and monitor; and access control by **static YAML pubkey
list**, which cannot track a live user base. That last one needs an edge gate (5e) to be safe.

**6. Deploy all of block/buzz.** *Pro:* it is precisely the reference architecture, in Rust,
Apache-2.0, ⭐27k, and does auth-on-GET properly. *Con:* it's a 30-crate, ~500 MB
relay/collaboration platform — search, workflows, voice, agents, git signing, multi-tenancy,
its own Postgres. We'd be adopting a competing platform to get one upload endpoint, and its
media layer thumbnails server-side, which assumes plaintext we will never give it.

**7. Vendor just the `buzz-media` crate.** *Pro:* more extractable than expected — one internal
dependency (`buzz-core`, which is pure with zero I/O deps), plus `rust-s3` with
`s3_addressing_style: Path` (GCS-ready) and `s3_endpoint`. Apache-2.0, so no license conflict
with a proprietary product. Includes the auth-on-GET logic and serious content validation.
*Con:* it's an **axum library crate**, not a runnable server, and we're actix-web — so either
port the handlers or run a second Rust service. Vendoring `buzz-core` drags in ~250 KB of
unrelated domain code (agent metrics, git perms, engram, managed agents). And vendored code
means we own the merge burden for upstream fixes forever.

**8. Implement the BUD endpoints in our Actix backend.** *Pro:* the only option where "is this
uploader one of our users?" is a Postgres query rather than a config file. **Zero new
dependencies** — `aws-sdk-s3` + `aws-config`, `secp256k1` + `sha2` + `hex`, and
`actix-governor` are all already in `webrtc/src-rust/Cargo.toml`. No new runtime, no new
datastore, one service to deploy and monitor, and the error/logging/audit conventions the repo
already mandates apply for free. Scope is genuinely small: four endpoints, and the hard
crypto (Schnorr verification) is already written and in use. *Con:* we own spec compliance and
its bugs; ~1–2 weeks rather than days; and no upstream to inherit fixes from.

**Chosen: option 8** (build-out in 5a). Two deciding factors:

- **Requirement (2).** Every off-the-shelf option either hardcodes the user list in config or
  inherits a different product's membership model, and this bucket holds privileged legal
  documents.
- **The mobile client.** MIL - Offline already authenticates against this Actix backend and
  already has the HTTP client and TLS trust set up for it (`auth/http.rs`). Putting Blossom on
  that same service means VD reaches it with **no new host, port, or config** — whereas a
  separate Deno service would add a second integration contract to keep in sync across two
  repos and two platforms. See "Cross-platform" below.

**Option 5 + the edge gate in 5e** remains specified below as the fallback if schedule pressure
later wins, so that pivot needs no re-planning.

#### 5e. Fallback only (blossom-server) — closing its upload access-control gap

> **Not the chosen path.** 5e–5g describe option 5 and exist only so a pivot under schedule
> pressure needs no re-planning. Skip to nothing — the work to do is in **5a** above.

The one real gap, and it needs solving rather than noting: blossom-server's only way to
restrict *who* may upload is `upload.requirePubkeyInRule: true` plus **pubkey lists written
into `config.yml`**. That can't track a live user base — every signup would need a config edit
and a restart. Left at `false`, `upload.requireAuth: true` accepts *any* valid Nostr
signature, i.e. an open write endpoint into our GCS bucket.

Fix it at the edge instead, which keeps blossom-server stock and unforked:

- Put blossom-server behind the reverse proxy, not on a public port.
- Add `POST /api/blossom/authorize` to our Actix backend: it receives the forwarded
  `Authorization` header, decodes the base64url kind-24242 event, verifies it, and resolves
  the pubkey against the `users` table — `200` or `403`, no body.
  **Reuse `authentication::global_auth::verify_signature(&NostrEventPayload, sig_hex) -> bool`**
  ([`global_auth.rs:227`](webrtc/src-rust/src/components/authentication/global_auth.rs#L227));
  it's kind-agnostic NIP-01 serialize → SHA256 → Schnorr verify, so it validates a 24242 event
  as-is. Layer the BUD-11 checks on top: `kind == 24242`, `created_at` in the past,
  `expiration` present and in the future, `t == "upload"`, `server` tag matches our host.
  Needs **no new dependencies** — `secp256k1`, `sha2`, `hex` are already in
  `webrtc/src-rust/Cargo.toml`, and `actix-governor` is there for per-pubkey rate limiting.
- The decision below (Threat Model, M5) is to authenticate and conversation-scope reads too, not
  only writes — so this option needs a **second** `auth_request` variant for `GET`, one that
  additionally resolves the blob's owner and checks the requester against
  `conversations(user_a_id, user_b_id)`, not just "is this a known pubkey":
  ```nginx
  location = /blossom-authorize-upload { internal; proxy_pass http://backend/api/blossom/authorize/upload; }
  location = /blossom-authorize-get    { internal; proxy_pass http://backend/api/blossom/authorize/get; }
  location /upload { auth_request /blossom-authorize-upload; proxy_pass http://blossom; }
  location /       { auth_request /blossom-authorize-get;    proxy_pass http://blossom; }
  ```
- blossom-server still independently enforces BUD-11 (`upload.requireAuth: true`), so this is
  an added gate, not a replacement — a proxy misconfiguration doesn't produce anonymous writes.
  It cannot, on its own, enforce conversation scoping on GET — a proxy misconfiguration there
  would fall back to blossom-server's own open-read default, which is a real regression risk
  this option carries that option 8 does not (the check lives in the same service either way).

#### 5f. Fallback only (blossom-server) — configuration

Full annotated reference: `config.example.yml` in that repo. What matters for us, with the
reasoning, since several of these are non-obvious:

```yaml
publicDomain: "blobs.autodrafter.example"   # bare hostname, no scheme — REQUIRED behind a
                                            # proxy, else descriptor `url`s use the Host header
storage:
  backend: s3
  s3:
    endpoint: https://storage.googleapis.com
    bucket: "${GCS_BLOSSOM_BUCKET}"
    accessKey: "${GCS_HMAC_ACCESS_KEY}"     # GCS HMAC key, per service account
    secretKey: "${GCS_HMAC_SECRET}"
    region: auto
    # publicURL: INTENTIONALLY UNSET — setting it makes GET 302-redirect straight to the
    # object, putting blob delivery outside our logs and requiring a public bucket.
    tmpDir: ./data/s3-tmp                   # buffers uploads; size for 25 MB × concurrency
  rules:
    - type: "application/octet-stream"      # our blobs are opaque ciphertext
      expiration: "10 years"                # see the caveat below
upload:
  enabled: true
  requireAuth: true                         # BUD-11
  maxSize: 26214400                         # 25 MB, matched to the client cap
mirror:   { enabled: false }                # don't let anyone pull arbitrary URLs into our bucket
media:    { enabled: false }                # BUD-05 rewrites bytes → destroys the AEAD
list:     { enabled: false }                # blob-enumeration oracle
report:   { enabled: false }                # public report endpoint is meaningless here
landing:  { enabled: false }                # don't publish storage stats / accepted MIME types
```

Three caveats worth catching now rather than in production:

- **`storage.rules[].expiration` is unaccessed-time pruning, not a retention period.** An
  attachment nobody has re-opened can be deleted. Set it generously (or `rules: []` to disable
  pruning) and let **GCS object lifecycle policy be the real retention mechanism** — which is
  also the only thing that actually satisfies a destruction obligation.
- **`rules` doubles as the MIME allowlist**: a non-empty list rejects unmatched types with
  `415`. Since every chat blob is `application/octet-stream`, per-type retention tiers are
  meaningless for us — one rule is correct.
- **libSQL/SQLite is a second datastore** to provision, back up, and monitor. It holds blob
  metadata and ownership, so losing it loses the ownership records even though the bytes
  survive in GCS. Prefer a persistent disk on a GCE VM or GKE; a stateful SQLite file rules
  out plain Cloud Run.

#### 5g. Fallback only (blossom-server) — smoke-test first

**GCS multipart is the likeliest incompatibility.** blossom-server's S3 client splits uploads
at 64 MB; our 25 MB cap sits below that, so we should never hit the multipart path — verify
that, because it's the difference between "works" and "works until someone raises the cap."
Confirm on day one: a `PUT /upload` lands an object keyed by ciphertext sha256, `GET` returns
byte-identical bytes, and the bucket is not publicly readable.

#### 5a. The build-out (chosen) — Blossom endpoints in the Actix backend

Four endpoints, no BUD-04/05/09/12. **No new crates.**

- New `src-rust/src/components/api/blossom.rs`. Paths per the architect's chart:
  `PUT /media/upload`, `HEAD /media/upload` (BUD-06 preflight),
  `GET|HEAD /media/{sha256_ext}` — see the reconciliation section for the BUD-05 naming
  caveat. **`GET` is
  authenticated and conversation-scoped** — see "Blobs readable by hash" in the threat model;
  that check is the main thing distinguishing this from an off-the-shelf server.
- New `src-rust/src/components/authentication/blossom_auth.rs`: parse
  `Authorization: Nostr <base64url>` (accept plain base64 too), then **reuse
  `authentication::global_auth::verify_signature(&NostrEventPayload, sig_hex) -> bool`**
  ([`global_auth.rs:227`](webrtc/src-rust/src/components/authentication/global_auth.rs#L227))
  — kind-agnostic NIP-01 serialize → SHA256 → Schnorr verify, so it validates a kind-24242
  event as-is. Layer the BUD-11 checks on top: `kind == 24242`, `created_at` in the past,
  `expiration` present and in the future, `t` matches the endpoint verb, `x` matches the posted
  bytes' hash, `server` tag matches our host. Then resolve the pubkey against `users`.
- **Storage: extend [`services/storage.rs`](webrtc/src-rust/src/components/services/storage.rs),
  do not invent a `BlobStore` trait.** An earlier draft of this plan specified one because the
  GCS design was unsettled; it since landed on `main` and already provides
  `build_client()` (custom endpoint + `force_path_style(true)` + HMAC creds — the GCS-interop
  config we wanted), `media_bucket()`, `document_bucket()` and `public_url()`. The only addition
  needed is a third bucket accessor:
  ```rust
  // StorageBuckets gains: messaging: String
  messaging: std::env::var("STORAGE_MESSAGING_BUCKET")
      .unwrap_or_else(|_| "autovisiondrafter-messaging-001".into()),
  pub fn messaging_bucket() -> &'static str { &buckets().messaging }
  ```
  Then propagate the new var to `.env.example`, `docker-compose.yaml`, and CLAUDE.md's
  backend-env list — the first two already enumerate the other `STORAGE_*` vars, so an omission
  here is silent.
- **⚠️ Fix a latent env-parsing bug in `storage.rs` while here — M5 is what makes it bite.**
  `docker-compose.yaml` passes every var as `${STORAGE_…:-}`, which sets an **empty string**, not
  an unset var. `std::env::var` returns `Ok("")` for that, so `unwrap_or_else` never fires and
  `if let Ok(endpoint)` succeeds: in CI, `media_bucket()` is `""` rather than `"autodrafter"`, and
  `public_url` builds `//bucket/key` off an empty endpoint. It's dormant today only because **no
  Postman collection currently exercises the upload endpoints** — M5 adds `blossom.json`, which
  will. Guard every read, e.g.
  `std::env::var("X").ok().filter(|s| !s.is_empty())`, and apply it to the existing accessors too,
  not just the new one.
- **CI needs a storage target.** There is no MinIO service in `docker-compose.yaml` and `.env.test`
  has no `STORAGE_*` at all, so with the guard above CI falls through to the AWS default path with
  no credentials. Cheapest correct answer: a local-filesystem branch used when no endpoint is
  configured, so `blossom.json` can round-trip a blob in CI without network or secrets. That keeps
  the dev/CI seam inside `storage.rs` instead of spreading a trait across the codebase.
- Stream the body; don't buffer. Set a per-route `PayloadConfig` at the 25 MB cap — note
  `main.rs` sets `JsonConfig` to 10 MB, which does **not** govern a raw `PUT` body — and hash
  while streaming so an `x`-tag mismatch is caught in one pass.
- Rate-limit uploads per pubkey with the already-present `actix-governor`.
- Error shape: the repo mandates `{error, code, details}` JSON
  (`.github/instructions/error-handling.instructions.md`) but Blossom clients expect bare status codes plus
  an optional `X-Reason` header. Emit both, and comment why, so nobody later "fixes" it.
- A `blobs` table (owner pubkey, sha256, size, mime, uploaded_at) for audit and ownership.
  Per the repo's own caveat, **mirror it into `webrtc/db/dump.sql` as well as writing the
  migration** — CI loads only `dump.sql` — and check the branch allocation table in
  `webrtc/docs/Change-Code-docs.md` before claiming a migration number.
- `postman/collections/blossom.json`. The existing suite forges JWTs in pre-request scripts,
  but this needs secp256k1 Schnorr signing, which Postman's sandbox can't do — pre-compute
  fixture auth events with far-future `expiration`, and cover the negative cases (expired,
  wrong verb, wrong `x`, unknown pubkey) in Rust unit tests where signing is easy.

## Phase 6 — User-nominated Blossom servers (decided, post-M1)

Management's request, worked through in
`webrtc/docs/chat-attachments/chat-attachments-blossom-server-choice.md`: let **any user** (no role
restriction) additionally point their chat attachments at a Blossom server they run
themselves — a settings screen modelled on Primal's — while everything else about the
feature (our own storage, our retention, our conversation-scoped read check) keeps working
exactly as Phase 5 built it. Two architectural questions were open when that doc was first
written; both are now decided.

**Decided — mirroring, not direct storage access.** A nominated server never gets a
credential into our GCS bucket. Every off-the-shelf Blossom server (including the one we'd
point users at, `hzrd149/blossom-server`) already speaks Google Cloud Storage as a plain S3
endpoint, so a user's own server is perfectly capable of holding its own copy under its own
retention — the only thing it cannot do is write into *our* bucket, and per-user credential
issuance was ruled out as an unworkable credential-lifecycle burden (any account, including
self-registered clients, can nominate a server — see the doc's "routes not taken" section for
the full elimination). Our backend gets its own copy by **pulling** it, not by trusting the
nominated server to push it.

**Decided — the mirror pulls, it does not push.** Two shapes were considered: the sender's
device dual-uploads to both the nominated server and ours, or our backend fetches a copy from
the nominated server after the sender's single upload completes. Dual-upload was the earlier
recommendation (simpler reachability story — the sender's own browser does both uploads).
**Management chose the pull**: our backend performs a BUD-04 `PUT /mirror` against the
nominated server, which is the standard meaning of "mirror" in the Blossom spec. This halves
what the sender's device has to push, at the cost of a new requirement: *our infrastructure*
must be able to reach the *nominated server*, which is a different and harder-to-verify
question than whether the sender's own browser can.

### Send path

1. Client uploads the encrypted blob once to the user's nominated server (BUD-02
   `PUT /upload`), same as Phase 2's `uploadEncryptedBlob` but pointed at the nominated
   server's URL instead of `CHAT_BLOSSOM_URL`.
2. Client sends the resulting URL to **our own** backend's `PUT /media/mirror`
   (Phase 5a's route family), reusing the same signed kind-24242 token — its `x` tag already
   commits to the ciphertext's sha256, so our backend can verify the bytes it fetches match
   before writing them into `messaging_bucket()`.
3. Our backend is the BUD-04 *target*; the nominated server is the *source* it pulls from.
   Message send does not wait on step 2 completing — see "never block send" below.

### Add-time verification — server-side, not a client ping

A ping only proves the *adding device* can reach the nominated server; the fetch that matters
later runs from our infrastructure over a different network path entirely, so a client-side
reachability check would pass for servers we can never actually mirror from. The check that
actually answers the question: when a user adds a server in settings, the client uploads a
small disposable test blob to it, then asks our backend to run the *real* rehearsal —
`HEAD /upload` preflight (BUD-06) against the nominated server, then a real `PUT /mirror` for
that test blob. Only a server that passes this round trip gets saved. Reject non-HTTPS
addresses outright (mixed content is a hard browser block regardless).

### Ongoing resilience

- Retry the real per-attachment mirror with backoff on failure.
- **Never block message delivery on the mirror.** The sender's obligation ends at their own
  successful upload to the nominated server; a failed or slow mirror is our backend's problem
  to retry and log, not a reason to fail the send.
- Automatic fallback to our own default server if the *upload* to the nominated server itself
  fails (not the mirror) — a non-technical user should never be blocked by their own
  configuration.

### SSRF protection is now mandatory

Once our backend fetches a URL a user supplied (the nominated server address, or whatever URL
it advertises for the blob), that endpoint is a target for server-side request forgery.
`hzrd149/blossom-server`'s own BUD-04 implementation already carries this protection —
reject loopback, link-local, and RFC 1918 private-range targets, and refuse redirects that
resolve to them. Our `PUT /media/mirror` handler (Phase 5a) must implement the same class of
defense before this ships; it is a hard requirement of doing pull-based mirroring at all, not
an optional hardening pass.

### Open question, not yet resolved

The pull happens *after* the send, so there is a window — between "sender's upload to their
nominated server succeeded" and "our mirror has landed in GCS" — where only the nominated
server holds the file. What should a recipient's client do if it requests the attachment
inside that window: wait/poll for the mirror, fall back to fetching the nominated server's
URL directly (which reintroduces the reachability problem, now for the recipient), or show a
transient "still arriving" state? This didn't exist as a question under dual-upload, where
both copies land atomically, and needs an answer before M8 (below) ships.

### File lifecycle applies uniformly, without new work on the nominated-server side

The compulsory mirror is what makes this simple: **every attachment ends up in our own GCS
bucket regardless of which server a user picked**, so the lifecycle Phase 5 already needs for
our own default doorway — see below — covers nominated-server traffic for free. We do not
need the nominated server to honor our retention rules; we simply keep our own pulled copy
under them. What we cannot do is make promises about the nominated server's own (briefer,
operator-controlled) copy, or verify it actually deletes anything on request.

### Lifecycle mechanics (applies to Phase 5's `blobs` table generally, not just Phase 6)

Settled design, folded in here because it was decided in the same round as the above and
belongs on the same `blobs` table:

- **GCS's built-in soft delete cannot implement this** — its recovery window is capped at
  7–90 days, and Google's own docs state lifecycle rules cannot permanently remove
  soft-deleted objects. Both halves of the wanted behavior (short active window, 6-month
  recoverable hold, then real erasure) fail on that mechanism.
- **Implement at the application layer instead**, on the `blobs` table Phase 5 already
  creates:
  - **Withdrawal** (after a short active window, ~7 days unaccessed): set `withdrawn_at`.
    The GCS object is untouched; our conversation-scoped `GET` simply refuses it and the UI
    renders "unavailable." No GCS call.
  - **Restoration**: clear `withdrawn_at`. Instant, idempotent, available to either
    conversation participant with no ops involvement — it's a flag flip, not a storage
    recovery operation.
  - **Permanent erasure at 6 months**: a lifecycle rule keyed on object age, or a sweeper
    worker if "6 months from withdrawal" (not "from upload") is the actual intent — object
    age and withdrawal age diverge, so pick the worker if that distinction matters.
  - Keep the existing GCS-level retention policy **unlocked** (never apply Bucket Lock) so
    the 6-month number stays changeable, and keep GCS's own 7-day soft delete as a *second*,
    independent net for genuine operator error — not the mechanism for the 6-month promise.
  - **Log both transitions to `audit_logs`** (withdrawal and erasure; actor, timestamp,
    object hash) — ISO/IEC 27002:2022 A.8.10 expects deletion events recorded. A new audit
    category needs the `CHECK` updated in **both** the migration and `dump.sql`, per the
    existing house caveat, or the write silently drops.
- **IT can reopen a file; it cannot re-inject one into a conversation.** Only MLS group
  members can produce a valid application message for that group — an admin/IT account holds
  no group key and is not a member. So "restore" is always: IT clears `withdrawn_at`, and the
  original participants re-download from the message's existing `imeta` reference. There is
  no admin-side re-send path, and support documentation must not imply one.
- **Reopening does not guarantee readability.** The returned bytes are still ciphertext; a
  user who lost their MLS key material (device loss, reinstall without keys) gets back a file
  nobody can open. Word this feature as "we can reopen your file," never "we can recover your
  documents" — the second promise can't be kept.
- **Local retention is the real open design question this creates.** The device is meant to
  be the durable copy, but nothing today makes a recipient actually keep one — someone who
  views an attachment without saving it loses access when it withdraws. Recommendation:
  prompt an explicit save action with a visible "not yet saved" marker, rather than silently
  caching decrypted attachments — the latter would widen the web client's known plaintext
  IndexedDB exposure (`webrtc/docs/chat/mls-chat-architecture.md` §3). This needs a UI decision as part of M4
  (attach/render UI) or its own follow-up, not a silent default.

### Cross-platform: MIL - Offline (Tauri mobile)

VD-mobile will exchange files with this webapp, so the attachment format is a **shared
contract**, not a web-only detail. Three consequences, one of which retires an existing risk
and one of which is a genuine blocker that predates this work.

**1. A documented risk is obsolete — worth recording.**
[`chat-marmot-feasibility-plan.md`](../chat/chat-marmot-feasibility-plan.md) lists under
Risks: *"Media files (images) may complicate the WebAssembly build, so we turn them off for now
and add them later."* That turns out not to bite. `mdk-core`'s `mip04` feature is a pure code
gate: `image`, `blurhash`, `fast-thumbhash`, `chacha20poly1305`, `hkdf` and `kamadak-exif` are
already **unconditional** dependencies of `mdk-core` (its `media_processing` module is not
feature-gated), so they already compile to wasm32 in our current build. Enabling `mip04` adds
**zero new crates** to the WASM bundle. The deferral was the right call at the time; it no
longer applies.

**2. Use mdk's `imeta` tag, never a custom envelope — this is now load-bearing.** Phase 1
deliberately calls `create_imeta_tag`/`parse_imeta_tag` rather than inventing a
JSON-in-`content` attachment format. With a second client in play that reasoning hardens: both
platforms go through a Marmot implementation, so a spec-conformant tag interoperates for free,
whereas a bespoke envelope would have to be reimplemented and version-matched by hand on
mobile. Do not "simplify" Phase 1 into a JSON payload.

**Interop risk: already mitigated, keep it that way.** Checked against the clone at
`~/Documents/REPOES/MIL-Offline` — `mil-offline/src-tauri/Cargo.toml` pins
**`mdk-core = "=0.8.0"`**, the exact version our WASM crate uses, and `nostr` 0.44 to match.
Both platforms therefore emit the same `mip04-v2` `imeta` field names
(`url`/`m`/`filename`/`x`/`n`/`v`) and interoperate today. The residual risk is *drift*: the
newer respec'd Marmot `encrypted-media-v2` renames these to
`locator`/`ciphertext_sha256`/`plaintext_sha256`/`nonce`, so whichever platform upgrades mdk
first breaks the other. Mitigations: **treat the exact-pin as a cross-repo contract and bump
both together**, and note mdk *validates* `v` and rejects unknown versions, so a mismatch
**fails closed** — the attachment won't render, rather than decrypting to garbage. Add a
cross-platform send/receive check to the release checklist.

**3. How VD reaches the Blossom server — it already can, with no new infrastructure.**
This is the strongest practical argument for option 8, and it only became visible after reading
the VD repo. Because the Blossom endpoints live on the **same Actix backend VD already
authenticates against**, VD needs no new host, port, TLS trust decision, or config key:

- `src-tauri/src/auth/http.rs` already has **`base_url()`** (env `AUTO_DRAFTER_BASE_URL`,
  defaulting to `https://192.168.1.144:6969` — our backend) and **`client()`**, a `reqwest`
  client with `danger_accept_invalid_certs(true)` for the mkcert cert. `PUT
  {base_url()}/media/upload` works through the existing plumbing.
- Had we chosen blossom-server instead, VD would need a *second* base URL pointing at a
  separate Deno service, its own TLS trust decision, and its own deployment target — a second
  integration contract to keep in sync across two repos, for both platforms.

VD's remaining work is genuinely small, and native Rust makes it easier than the web side —
no WASM bridging, and `mdk-core` is called directly:

- `src-tauri/Cargo.toml`: add `features = ["mip04"]` to the existing `mdk-core = "=0.8.0"`.
- New `src-tauri/src/mls_chat/media.rs`: `session.engine().media_manager(group_id)` →
  `encrypt_for_upload_with_options(...)` → upload ciphertext → `create_imeta_tag(&upload, url)`.
  All of it is already-present dependencies.
- New `src-tauri/src/blossom.rs`: build the kind-24242 auth event and `PUT` it. Reuse
  `auth::http::client()`, and follow the existing signing pattern in
  `auth/crypto.rs::build_signed_login(keys, kind, challenge)`, which already Schnorr-signs an
  arbitrary-kind NIP-01 event with the `nostr` crate — a Blossom auth event is the same shape
  with tags instead of a challenge in `content`.
- `src-tauri/src/mls_chat/send.rs`: `send_message` currently builds
  `EventBuilder::new(Kind::from_u16(9), text).build(pubkey)` and calls
  `create_message(&group_id, rumor, None)` — the same shape as our WASM path. Add `.tags(...)`
  for `imeta`, and surface `tags` on `MessageDto` (`types.rs`) so the mobile UI can render
  attachments.
- Storage is a **bonus, not a gap**: VD uses `mdk-sqlite-storage` with a SQLCipher key derived
  in `mls_chat/key.rs::derive_db_key`, so MIP-04 exporter secrets persist **encrypted at rest** —
  strictly better than the web's plaintext IndexedDB snapshot, which is a known gap in
  `webrtc/docs/chat/mls-chat-architecture.md` §3.

Two integration notes already recorded in [`AUTO_DRAFTER_API.md`](../historical_docs/AUTO_DRAFTER_API.md) apply to
the new routes too: add `tauri://localhost` to the CORS allowed origins, and the self-signed
mkcert certificate must be accepted by Tauri's HTTP client in dev. One browser-only workaround
drops out entirely — the `<img src>`-can't-carry-headers problem (Phase 2) doesn't exist in VD,
which fetches through `reqwest`.

**4. ⚠️ Multi-device is an unsolved blocker, and it is bigger than attachments.**
[`mls-chat-architecture.md`](../chat/mls-chat-architecture.md) §3 states the gap plainly:
*"No multi-device or multi-tab support for one account."* If one user is signed in on both the
webapp and VD-mobile under the same npub, two independent MLS engines share one identity key
and one group state, which MLS does not permit — the ratchet desynchronises and messages fail
to decrypt. **This affects the whole chat, not just attachments**, so it is not this plan's to
fix, but it must be resolved before the two clients are used concurrently by the same account.
Marmot has a `features/multi-device.md` spec to design against. Recommend a separate
spike ticket; flagging it here because "mobile app interacts with this webapp for file
transfer" is precisely the scenario that triggers it.

### Policy (my assumptions — change if you disagree)

- **Size cap — investigated. Recommend 25 MB for everything except video, 50 MB for mp4.**

  What actually binds, in order of severity — note that storage is *not* one of them; GCS and
  our Actix route (streaming, with a per-route `PayloadConfig`) would both take far more:

  1. **No resumable or chunked upload anywhere in Blossom.** `PUT /upload` is one request with
     the whole body. A failure at 90% restarts from zero, and this is a mobile app on cellular
     data. This is the dominant constraint and it argues for a low cap regardless of what the
     machines could handle.
  2. **WASM memory on the web path.** Encryption copies the plaintext into WASM linear memory,
     allocates the ciphertext alongside it, and both cross the JS boundary as `Uint8Array` — call
     it ~3× file size at peak. Inside an Android WebView on a mid-range device, 3× of a large
     file is a plausible OOM, and it fails at the least testable moment.
  3. **mdk's own default** is `MAX_FILE_SIZE = 100 MB` (`media_processing/types.rs:4`),
     overridable per call via `MediaProcessingOptions.max_file_size` — so mdk is not the limit,
     but it's the ceiling we'd be relaxing toward.

  25 MB is also the number users already have an intuition for, being the Gmail attachment
  limit — the right reference point for a document-exchange channel, and generous for a scanned
  PDF. Video is the awkward case: 25 MB of mp4 is roughly 30 seconds, so mp4 gets its own 50 MB
  tier. Raising video meaningfully beyond that isn't a config change — it needs application-level
  chunking (split into N blobs, manifest across multiple `imeta` tags), which stays out of scope
  for v1 and should be a separate ticket if video turns out to matter.

  Enforce in three places, and keep the numbers in one shared constant per platform:
  **(a)** client-side before encrypting, so the user gets an instant rejection;
  **(b)** via `MediaProcessingOptions.max_file_size` so mdk refuses too;
  **(c)** server-side from `Content-Length` *before* reading the body (`411` if absent, `413` if
  over). Note the server sees **ciphertext**, which is plaintext + a 16-byte AEAD tag, so its
  limit must be the plaintext cap plus that overhead, not the bare cap.
- **Allowed types — requires a two-path design, because mdk has its own allowlist.**
  `mdk-core`'s `SUPPORTED_MIME_TYPES` (`media_processing/validation.rs:24`) covers
  `image/jpeg`, `image/png`, `application/pdf`, `text/plain` and — good news — **`video/mp4`**.
  It does **not** include any Office or OpenDocument type, so `encrypt_for_upload` would reject
  docx/xlsx/pptx/odt outright. mdk provides an escape hatch for exactly this:
  `application/octet-stream` (`validation.rs:67`) skips both the allowlist and byte-sniffing and
  hands validation back to the application.

  So split the requested list by path:

  | Type | MIME passed to mdk | Validation |
  |---|---|---|
  | jpeg, png | `image/jpeg`, `image/png` | mdk sniffs bytes vs. claimed type; EXIF stripped; thumbhash generated |
  | pdf, txt | `application/pdf`, `text/plain` | mdk allowlist |
  | mp4 | `video/mp4` | mdk allowlist |
  | docx, xlsx, xls, pptx, odt | `application/octet-stream` (escape hatch) | **ours** — see below |

  Two consequences to handle deliberately:

  - **The escape hatch means mdk validates nothing, so we must.** For the Office/OpenDocument
    path, check the extension against an allowlist *and* sniff magic bytes ourselves: docx,
    xlsx, pptx and odt are all ZIP containers, so require `PK\x03\x04`; legacy `.xls` is OLE2
    (`D0 CF 11 E0 A1 B1 1A E1`). Without this, "docx" is an unchecked byte bag.
  - **`m` is authenticated metadata and feeds the key derivation**, so it cannot carry the real
    Office type without breaking the pinned wire format. The real type is instead recovered from
    the **filename extension**, which is safe because the filename is in the AEAD's AAD and
    therefore authenticated — a tampered extension fails decryption. `AttachmentBubble` picks its
    icon from the extension when `m` is `application/octet-stream`.
  - Only images get EXIF stripping and byte-level anti-spoofing (mdk gates that on
    `mime_type.starts_with("image/")` — `encrypted_media/metadata.rs:45`). Non-images, including
    mp4, pass through unprocessed and are simply encrypted, so there is no heavy video decode.
- **BUD-06 preflight (`HEAD /upload`)** before pushing bytes, so an oversize file fails fast
  instead of after a 25 MB upload.

### Threat model — what still leaks

Encryption removes content exposure. It does not remove metadata exposure, and this should
be written down rather than discovered later:

- **Blobs readable by hash — fixed, not accepted.** BUD-01's default posture is an
  unauthenticated `GET` with `Access-Control-Allow-Origin: *`, which leaks a blob's existence,
  exact size, and upload time to anyone holding the hash. Because option 8 means we *own* the
  server, we can close this properly. Three layers, cheapest first:

  1. **Require BUD-11 auth on `GET`.** Demand a signed kind-24242 event with `t=get`, a future
     `expiration`, a `server` tag matching our host, and an `x` tag matching the requested hash —
     the same verification path as upload, just a different verb. Scope grants **per-blob via
     `x`**; do *not* accept the server-wide grant BUD-11 also permits, since that hands out a
     token good for every blob on the host until it expires.
  2. **Authorize per conversation — this is the real fix, and it beats the reference
     architecture.** Buzz checks only relay-wide membership, so any authenticated user who
     learned a hash could fetch it. We can do better with data we already have: the `blobs` table
     records the uploader, and `conversations(user_a_id, user_b_id)` records who is talking to
     whom. Allow a `GET` only if the requesting pubkey is the uploader **or** the uploader's peer
     in that conversation. A leaked hash then buys an outsider nothing at all.
  3. **Stop advertising.** Don't send `Access-Control-Allow-Origin: *`; send
     `Cache-Control: private, no-store`; keep `GET /list/<pubkey>` unimplemented so hashes can't
     be enumerated in the first place.

  Two notes on cost. **This is a deliberate deviation from BUD-01**, which *mandates* open reads
  and permissive CORS — acceptable because every client is ours, but it must be written down so
  nobody later "fixes" us back into conformance, and it means third-party Blossom clients cannot
  read our blobs (which is the point). And it costs the client nothing: Phase 2's
  `fetchEncryptedBlob` already mints a `t=get` event and already fetches via `fetch` into a
  `blob:` URL rather than `<img src>`, precisely because browsers won't attach headers to an
  image request. VD gets it free through `reqwest`.

  Defence in depth, not the only defence: even with all of this, the ciphertext is useless
  without the group key. Layer 2 is what turns "useless to read" into "impossible to fetch."
- **Uploader identity is bound to the blob** by the kind-24242 signature, and our npubs are
  also the public lawyer-directory identities. On our own server that's an internal audit log
  rather than a leak — desirable, even, for compliance. Worth being deliberate that it is a
  log we now own and must retain and protect accordingly.
- **Retention becomes ours — that's the main win of the private server.** GCS object lifecycle
  policy on the bucket is the actual enforcement mechanism for a document destruction
  obligation; Blossom's own `DELETE /<sha256>` is advisory and BUD-01's `Sunset` header is
  explicitly not a permanent-deletion signal, so neither is sufficient on its own. Two
  corollaries: **(a)** do not *push* privileged blobs out to third-party servers, because
  `DELETE` never reaches a copy sitting on someone else's server and each copy is one we cannot
  compel to disappear — this is still true, and is distinct from Phase 6's decided *pull*
  mirror, which brings a copy of a user-nominated server's blob *into* our own bucket, where our
  retention policy does apply to it; **(b)** ~~deletion needs an actual policy decision...
  nobody has made yet~~ — **resolved**, see "Is the 6-month floor defensible?" and Phase 6's
  "Lifecycle mechanics" below: retention is 6 months, application-layer withdrawal (not GCS
  soft delete), and a deleted chat message blocks/hides rather than destroys the blob early.
- **Dedup is a correlation oracle** — mitigated for free, because Marmot mandates a fresh
  random 12-byte nonce per encryption, making the ciphertext hash unpredictable from the
  plaintext.
- Do not enable `GET /list/<pubkey>` anywhere in our client; it turns hash enumeration into a
  single request. BUD-12 itself calls it "optional and unrecommended."

### Alignment with the house storage design

[`mil-online-storage-architecture.md`](../storage/mil-online-storage-architecture.md) flags
two red paths. One of them, **Problem B**, is the same concern as our threat model, stated in
its own words: *"storage location and storage isolation are not the same thing… If superadmin's
IAM role has broad `storage.objects.get` access, documents that should only be visible to a
client and their specific lawyer become readable by the platform superadmin by default."*

**Chat attachments are immune to Problem B by construction, and they are the only storage path
that is.** Every other path on that map — pro-bono proof, screening evidence, payment proof,
lawyer ID/affidavit — stores plaintext, so its confidentiality genuinely depends on getting IAM
scoping right. Ours stores ChaCha20-Poly1305 ciphertext whose key never leaves the two
participants' devices, so a superadmin with full `storage.objects.get`, a leaked HMAC key, or a
future IAM misconfiguration all yield unreadable bytes. Worth stating explicitly in the security
review (M7), because it is the strongest argument for this design and it generalises: the same
pattern would retire Problem B for the other paths too, if they ever move to E2E encryption.

Consequences for how we build it:

- The doc's fix for Problem B is *"per-object ownership metadata tied to the client's account,
  not the accepting lawyer's."* Our equivalent is the `blobs` table plus the conversation-scoped
  `GET` check — same intent, enforced at the application layer instead of in object metadata.
  Mirroring the owner into GCS object metadata as well is cheap defense-in-depth and makes the
  bucket self-describing during an incident; worth doing, not worth blocking on.
- Its other recommendations — **CMEK with the KMS key scoped away from the superadmin service
  account, uniform bucket-level access, Cloud Audit Logs, narrow superadmin IAM, and a
  break-glass path** — are **infra configuration owned outside this epic**, not code we write.
  For us they are defense-in-depth rather than load-bearing, so they should not gate M5; but the
  messaging bucket should still get uniform bucket-level access and audit logs, and M7 should
  record which of them were actually applied rather than assumed.
- Minor landmine spotted while reading `.env`: `STORAGE_IDENTITY_BUCKET=autodrafter-idenity` is
  misspelled ("idenity"). Harmless if the real bucket carries the same typo, breaking if it
  doesn't. **Now confirmed a real mismatch** — see the architecture chart below, which names the
  bucket `autodrafter-identity`.

### Retention and deletion — what the repo already commits to

Two prior decisions bear directly on the retention question, and both were already made.

**1. Enforceable retention was an explicit selection criterion.**
[`chat-architecture-decision.md`](../chat/chat-architecture-decision.md) §4 rejects public
Nostr relays because *"it puts privileged client communications on public servers we do not
control. We cannot guarantee the messages are kept, cannot guarantee where in the world they are
stored, and **cannot enforce deletion or retention**… It does not fit a law practice."* A 6-month
retention floor in a bucket we own is precisely the enforceable retention that memo wanted, so
the architect's configuration **satisfies a stated house requirement** rather than inventing one.
Note the nuance worth recording: AD-101 gives *attachments* back the storage-location control,
durability and retention enforcement that `webrtc/docs/chat/chat-nostr-epic.md`'s **D1** knowingly gave up for
messages ("no control over storage location, no durability guarantee, weak retention/compliance
enforcement"). Attachments end up better governed than the message bodies carrying them.

**2a. The compliance tension is already resolved by a deliberate two-tier design.** `README.md`
documents the split explicitly: the in-session sidebar chat is *"server-readable, AES-256-GCM at
rest — **for compliance/audit, not E2E**"*, while the 1:1 client↔lawyer chat is *"end-to-end
encrypted… the backend never sees plaintext or ciphertext."* Compliance review is served by the
session channel, not this one, so E2E attachments on the 1:1 channel don't erode an obligation —
they sit on the side of the line that was always meant to be private. Same for documents that
*must* be firm-reviewable: those already have a server-readable path (the document/pro-bono
bucket via presign + `resolve_document_access`). Worth stating in M7 so the reviewer sees the
two paths as intentional rather than inconsistent, and so nobody later "fixes" AD-101 by
weakening its encryption.

**2. "The firm cannot read it" is already a locked decision, not a new risk.**
`webrtc/docs/chat/chat-nostr-epic.md` records under Locked decisions: **"D2 — Compliance posture: full end-to-end.
The firm itself cannot read messages (no compliance review, audit, or recovery)."** E2E
attachments are therefore consistent with the accepted posture. But it must be restated for
attachments in M7, because the consequence is sharper for documents than for chat text: the
6-month retention floor guarantees the ciphertext *exists* and is tamper-evident; it does **not**
make the file producible under a legal hold or e-discovery request, because no one at the firm
holds a key. Retention here buys durability and provable existence, not readability. That is a
legitimate design under D2 — it just should be a conscious, written-down answer rather than a
surprise during a dispute.

**3. ⚠️ Crypto-shredding is epoch-granular as designed — which is why per-attachment keys are an
open decision, not a non-starter.** (Corrected: I first wrote this off entirely; see "Is the
6-month floor defensible?" below for why it's actually the recommended direction, and what it
costs.) The obvious escape from a retention lock is cryptographic erasure: leave the ciphertext
and destroy the key. That does not work at per-file granularity *as MIP-04 stands*, because it
derives the file key deterministically:
`file_key = [redacted] … ‖ plaintext_sha256 ‖ media_type ‖ filename ‖ "key")`,
where `media_secret = MLS-Exporter(…)` **at the message's source epoch**. The key is derived on
demand, never stored, so "destroy this one file's key" means "forget that epoch's media secret" —
which destroys *every* attachment sent in that epoch, not the one the user deleted. Any
crypto-shredding story therefore needs a different key scheme — a per-file random key wrapped
under the epoch secret. That is a real option and the standards favour it, but it is **not cheap**:
it deviates from mdk's MIP-04 tag format and so from the cross-repo contract with VD. Treat it as
a joint decision to take **before M1 freezes the wasm surface**, not as a drop-in fix.

### Is the 6-month floor defensible? What the standards actually say

Researched against ISO 27001/27002, ISO 15489, OWASP, NIST SP 800-88, GCS mechanics, and
Philippine law. **Two of my earlier conclusions in this plan were wrong and are corrected below.**

**Correction 1 — the retention floor is not the exposure, and 6 months is *short*, not long.**
I had framed this as "a retention floor pulls against a destruction obligation." Against
legal-sector norms it's the opposite: US state-bar guidance converges on **5–7 years** (ABA Model
Rule 1.15 mandates 5 years for trust records; Rule 1.16(d) requires surrendering client papers on
termination), UK is a **6-year** regulatory minimum with 7–15 commonly recommended. And in our
jurisdiction the **CPRA (A.M. No. 22-09-01-SC) Canon III §56** obliges a lawyer on termination to
*"immediately render a full account of and turn over all documents, evidence, funds and
properties belonging to the client"* — a **turn-over** duty, not a destruction one. So nobody will
attack 6 months for being too long; the live risks are (a) blocking a data-subject request and
(b) **under-retention against professional duty and malpractice windows.** Worth putting to
management in that direction, which is the reverse of what I said earlier.

**Correction 2 — I was too quick to rule out cryptographic erasure.** I wrote that per-file
crypto-shredding was unavailable and shouldn't be pursued. The key-derivation constraint I
described is real (see above: MIP-04 derives the file key from the epoch exporter secret, so
shredding is epoch-granular and would destroy unrelated attachments). But the correct conclusion
isn't "don't pursue it" — it's **"it requires a per-attachment content key wrapped under the
epoch key,"** i.e. a design decision to take now rather than a dead end. See the trade-off below,
because it is genuinely in tension with another ground rule.

**What the standards actually require:**

- **ISO/IEC 27002:2022 A.5.33 (Protection of records)** — a *functional records retention
  schedule* per record type, plus procedures that destroy records safely once retention lapses.
- **A.8.10 (Information deletion)**, new in 2022 — triggered by *"no longer required"*, **not** by
  user request; deletion methods must comply with applicable law (i.e. it *expects* a
  legal-retention override); it **explicitly contemplates cryptographic erasure for encrypted and
  cloud storage**; and it expects deletion events to be **recorded for audit**.
- **A.5.34 (Privacy and protection of PII)** — meet applicable PII law, with emphasis on
  preservation.
- **ISO 15489-1:2016** — retention is set by *appraisal* producing a **disposition authority**:
  record class → minimum retention → disposition action. **A minimum-retention floor is precisely
  this model**, so the floor is consistent with the standards. What's missing is that ours is
  currently an infra default, not a written disposition authority.
- **OWASP** — cite carefully. **ASVS 5.0 §14.2.7 (Level 3)** requires retention classification
  with automatic/scheduled deletion; our lifecycle rule arguably satisfies it. But **ASVS does
  *not* require deletion-on-demand** — 4.0.3's §8.3.2 ("users have a method to remove or export
  their data on demand") was **dropped** in 5.0's V14. The on-request obligation comes from
  **OWASP Top 10 Privacy Risks P6 — Insufficient Deletion of Personal Data**, *"failure to
  effectively and/or timely delete personal data after termination of the specified purpose **or
  upon request**."* **P6 is the one our current design fails on its face**, and it's the strongest
  single argument for adding cryptographic erasure.
- **NIST SP 800-88 Rev. 1** treats **Cryptographic Erase as a "Purge"-grade** sanitization method,
  on the precondition that **plaintext was never written to the media** and the cipher is
  adequately strong (ISO/IEC 27040 floor: ≥128-bit). **Our architecture satisfies that
  precondition unusually cleanly** — encryption happens client-side, so GCS never held plaintext,
  and ChaCha20-Poly1305 is 256-bit. Most cloud deployments cannot honestly make this claim; we can.
- **Philippines** — DPA IRR **§19** (don't retain longer than necessary; keep a retention schedule
  with erasure/disposal timelines) and **§34** (right to erasure **or blocking** — suspend,
  withdraw, or order blocking/removal/destruction). **"Blocking" is a statutory remedy in its own
  right**, and where another law mandates retention the controller may decline immediate deletion
  but must restrict processing to that retention purpose. That is exactly the doctrinal shape of
  what we'd be doing. **NPC Circular 2023-06** (in force since Apr 2024) additionally names
  **encryption among acceptable means of electronic disposal** — our best local authority for
  crypto-erasure, but see the caveat below.

**Recommendation — do all four:**

1. **Keep the 6-month floor and keep the policy UNLOCKED.** It's consistent with ISO 15489's
   model, short by sector norms, and unlocked means the number stays changeable. Never apply
   Bucket Lock: locked policies can only be extended, never shortened or removed.
2. **Make "blocked" real, not cosmetic.** On message delete, tombstone the `blobs` row so the
   conversation-scoped `GET` refuses it. Without this, "deleted" means "still fetchable by anyone
   who kept the hash and is still in the conversation."
3. **Record disposal as evidence** (A.8.10, and the EDPB's "verifiable" criterion): log
   withdrawal and lifecycle-erasure events with timestamp, object hash and actor. **Not
   key-destruction** — see the resolution note below the "open design decision" paragraph: the
   shipped design does not do per-file cryptographic erasure, so there is no key-destruction
   event to log, only the withdraw/erase transitions on the `blobs` row (already specified in
   M5 and Phase 6's "Lifecycle mechanics"). Adding a new `audit_logs` category means updating
   the `CHECK` in **both** the migration and `dump.sql`, or the write is silently dropped.
4. **Write the disposition authority down** — record class ("client chat attachment"), retention
   basis, disposition action at 6 months, destruction method. ISO 15489 and A.5.33 require a
   *decision on record*; an infra default isn't one. This is the gap an auditor finds first.

**The open design decision: per-attachment keys for cryptographic erasure.** Adding a per-file
random content key, wrapped under the epoch secret, would give a discrete loggable destruction
event and answer P6 — and our client-side-only plaintext makes the CE claim unusually strong. But
it **conflicts with this plan's own ground rule** to use mdk's `create_imeta_tag`/`parse_imeta_tag`
unmodified, because MIP-04's tag has no field for a wrapped key: carrying one means either an
extra `imeta` field mdk won't emit or parse, or bypassing `encrypt_for_upload` entirely (losing
its EXIF stripping, MIME sniffing and decompression-bomb limits). Either route breaks the
cross-repo wire-format contract with VD. **So this is a joint decision with the VD team, not a
unilateral M5 change** — and it should be taken before M1 freezes the wasm surface, since M1's
tests already exercise decryption across an epoch change. Also note CE only holds if **every**
copy of the key dies, and the web client's IndexedDB snapshot is plaintext today
(`webrtc/docs/chat/mls-chat-architecture.md` §3) — that gap would defeat the claim, so it would need fixing in the
same breath.

> **Resolved by inaction, and correctly so — this paragraph is now historical, not a live
> decision.** M1 has since shipped (123 Rust tests passing) using mdk's `create_imeta_tag`/
> `parse_imeta_tag` completely unmodified — no per-attachment key, no extra `imeta` field. And
> Phase 6's "Lifecycle mechanics" settled on a different destruction method entirely: real GCS
> object erasure at the 6-month boundary via `withdrawn_at` and a lifecycle rule, not
> cryptographic erasure. M5's notes are explicit: "do not attempt crypto-shredding." So the
> per-attachment-key path described above was considered and not taken — the wire-format
> ground rule won out over the P6 argument for CE. The standards research above still earns its
> place: it's the justification for *why real erasure at 6 months is an acceptable destruction
> method* (NIST 800-88 Clear/Purge via actual deletion), not for a cryptographic-erasure feature
> that isn't being built. If P6 (deletion-on-request) becomes a harder requirement later, this
> section is where to restart that conversation — but there is nothing left to decide "before
> M1 freezes the wasm surface," because M1 is already frozen and shipped without it.

**Three things not to over-claim** (flagged because they'd be easy to overstate in a security
review):

- **Do not write "cryptographic erasure = DPA §34 / GDPR Art. 17 erasure" as settled law.** No
  regulator has held it. The EDPB endorses key destruction as a *technique* (Guidelines 02/2025)
  but was asked directly whether it constitutes Art. 17 erasure and has not answered; its
  coordinated enforcement action insists erasure be verifiable and irreversible and rejected
  encryption-of-backups as a substitute. Frame CE as our *destruction method* per NIST 800-88 /
  ISO 27040 / A.8.10, over ciphertext that never existed in plaintext, plus a documented
  legal-retention basis for the residue.
- **Verify NPC Circular 2023-06 first-hand** before it goes in a policy document — the
  "encryption as disposal" point comes from secondary summaries; the NPC's own PDF blocked
  automated fetch, and it's our best local authority so it deserves a primary-source check.
- **ISO control text is copyrighted.** Everything above is paraphrase from secondary sources. If
  these controls go into an audit-facing document, buy the standard and quote the normative text.
  Likewise confirm edition/status before citing "ISO 27040:2024" or "NIST 800-88 Rev. 2" — only
  Rev. 1 (Dec 2014) is confirmed final.

### Reconciliation with the architect's flow chart

The architecture owner supplied a mermaid flow chart (in `~/Downloads/chat-attachments-epic.md`,
**not** the committed copy — that snapshot predates the GCS findings above and still says
*"Put storage behind a `BlobStore` trait… the GCS design is not final"*, so **merge the diagram
in; do not take the file wholesale** or it reverts `storage.rs` reuse and the env-parsing fix).

**It confirms the design.** Blossom endpoints serve messaging only, while the existing presign
flow keeps serving media/document/identity. The messaging bucket is explicitly annotated
*"backend streams bytes itself — never presigns this bucket"*, matching our proxy-not-redirect
decision. Auth is *"signed Nostr kind:24242 event (BUD-02/11) + conversation-membership check
(conversations table) — deviates from spec's open-read default, intentionally"*: our design,
independently arrived at. Keys are content-addressed sha256 over opaque MIP-04 ciphertext.

**It answers two things this plan had left open.**

1. **Retention is decided: 6 months, unlocked, with 7-day soft delete**, CMEK
   `messaging-bucket-key`. Verified against Google's docs: while a retention policy is in force
   *"the object cannot be deleted or replaced."* **So as configured, a Blossom `DELETE` fails and
   message deletion cannot remove the file** — the UI must treat deletion as hiding the message,
   and M5/M7 should assert that rather than discover it.
   **But "unlocked" is load-bearing and I initially under-weighted it:** an unlocked policy
   *"allows authorized users to modify or remove an object's retention configuration without any
   limitations"*, and our service account holds Storage Object Admin. So this is a **reversible
   policy choice, not a hard technical bar** — if the decision later goes the other way, we can
   shorten or lift the retention without re-provisioning the bucket. (A *locked* policy would
   have been irreversible; it isn't locked.) That materially lowers the stakes of getting the
   number right first time.
2. **Every Problem-B mitigation is answered, and more strongly than the storage doc asked.**
   Per-bucket CMEK from `autodrafter-keyring` (asia-southeast1, software, symmetric), uniform
   bucket-level access, *"no allUsers anywhere"* enforced by the org's Domain Restricted Sharing
   policy, and a single service account `autodrafter-storage-prod` described as *"the ONLY
   principal with any bucket access."* No human principal — superadmin included — holds bucket
   read at all. M7's acceptance criterion becomes "record these", not "investigate whether any
   exist".

**Four discrepancies to settle before M5 starts:**

| Item | Flow chart | Actual / this plan | Resolution |
|---|---|---|---|
| Messaging bucket name | `autodrafter-messaging` | `.env`: `autovisiondrafter-messaging-001` | **Resolved: `.env` is authoritative** — use `autovisiondrafter-messaging-001`. The chart's name is shorthand and should be corrected in the diagram. |
| Identity bucket name | `autodrafter-identity` | `.env`: `autodrafter-idenity` (typo) | Real mismatch. Outside AD-101, but file the one-liner. |
| Endpoint paths | `PUT /media/upload`, `GET /media/{sha256_ext}`, `HEAD /media/upload` | plan used `/blossom/…` | Adopt the chart's — architect's call, and it matches Buzz. But flag the collision: **BUD-05 defines `PUT /media` as the transcode endpoint we deliberately do not implement**, so `/media/upload` sits confusingly adjacent to a spec route we reject. Either nest deeper (`/media/blob/…`) or document the choice in-code. |
| Storage abstraction | "BlobStore trait → aws-sdk-s3 pointed at storage.googleapis.com" | `services/storage.rs` already is exactly this | No real conflict — the chart's box is conceptual. Implement by extending `storage.rs` with `messaging_bucket()`, not by adding a trait. |

**Two further notes from checking the chart against the code:**

- `resolve_document_access` (`api/aws.rs:165`) exists — the chart accurately describes today's
  presign authorization.
- `get_identity_upload_url` does **not** exist, and nothing reads `STORAGE_IDENTITY_BUCKET`. The
  identity bucket is designed but unimplemented, i.e. parallel work outside AD-101 — don't assume
  it's available.
- Housekeeping: in that Downloads copy the flow chart appears **twice** — once unfenced inside
  M6's ticket body (a paste accident that would drop the whole diagram into the M6 issue) and
  once correctly ```` ```mermaid ````-fenced after M7. Only the second placement is right.

---

## Deliverable: EPIC + sub-tickets for developer approval

**Status: `webrtc/docs/chat-attachments/chat-attachments-epic.md` exists and is tracked, with local modifications
pending commit** (not untracked — that was true only at an earlier point in this session). It
still needs a refresh before the tickets are filed to bring it up to the current state of this
plan: M5's notes (reuse `services/storage.rs`, `messaging_bucket()`, the empty-string env bug,
CI storage target, the mirror endpoint and lifecycle column), M7's notes/AC (Problem-B immunity,
the M8 negative tests, the lifecycle cycle test), the Ground-rules line about the Blossom/S3
toggle, and — new since the last refresh point — **the entire M8 ticket and Phase 6 section**,
which the committed epic doc does not have at all yet.

The original instruction, for reference: produce it following the house epic format
set by [`chat-marmot-epic.md`](../chat/chat-marmot-epic.md): prose intro, *Why a separate
epic*, *Ground rules / decisions carried in*, *Build order*, then one fenced ` ```md ` block per
ticket — the `[EPIC]` parent first, then each `M`-numbered sub-ticket. Every block uses
[`github-issue-template.md`](.github/instructions/github-issue-template.md) (imperative title;
only `💡 Story`, `🛠️ Acceptance Criteria`, `📜 Notes`, `📚 Resources`; readable by a developer
and an attorney alike). I'll confirm the wording before filing anything, since posting issues is
outward-facing.

**Ticket ID: `AD-101`** (confirmed). Sub-tickets are `AD-101 / M1`…`M8`, matching the
`M`-numbering convention AD-65 used. M8 (user-nominated servers) is numbered after M6 rather
than inserted mid-sequence, since it was decided after M1–M7 were already drafted and depends
on M2/M4/M5 rather than replacing any of them.

**Build order:**
`M1 (wasm media) → M2 (Blossom client) + M5 (Blossom server) → M3 (transport) → M4 (UI) → M6 (VD parity) → M8 (nominated servers) → M7 (interop + security)`

M2 and M5 are independent and parallelisable; M5 is the only one touching `src-rust`. M8
depends on M2 (its client upload path), M4 (the settings surface it extends) and M5's
`PUT /media/mirror` route, so it sits after the core feature ships, not alongside it — this
matches the recommended sequencing in `webrtc/docs/chat-attachments/chat-attachments-blossom-server-choice.md` ("our
doorway first, the settings screen second"). M7 moves to last so it can cover M8's new
surface, not just M1–M6's.

Full bodies for all eight are drafted under "Sub-tickets" below; this table is the index.

| Sub-ticket | Scope | Plan ref |
|---|---|---|
| **M1** | Enable `mdk-core`'s `mip04`; add `encryptAttachment`/`decryptAttachment` to the WASM engine; stop dropping rumor tags in `processMessage`/`getMessages`; widen `createMessage` to take tags | Phase 1 |
| **M2** | Blossom client: factor out the duplicated kind-24242 auth builder, add encrypted upload/fetch, pin chat uploads to `CHAT_BLOSSOM_URL` | Phase 2 |
| **M3** | Transport plumbing: `ChatMessage.attachments`, structured pre-handshake queue, and fix the `body`-equality optimistic reconciliation | Phase 3 |
| **M4** | UI: reusable `AttachmentPicker` + `AttachmentBubble`, mounted in both chat surfaces | Phase 4 |
| **M5** | Blossom server in Actix: BUD-01/02/04/06/11 endpoints (upload, preflight, authenticated conversation-scoped GET, **pull-mirror with SSRF guarding**), `messaging_bucket()` on `services/storage.rs`, `blobs` migration incl. `withdrawn_at` lifecycle column (+ `dump.sql` mirror), Postman collection | Phase 5a |
| **M6** | VD-mobile parity: `mip04`, `media.rs`, `blossom.rs`, `imeta` tags in `send.rs`, `tags` on `MessageDto` | Cross-platform |
| **M8** | User-nominated Blossom servers: settings screen, add-time server-side verification round trip, pull-based mirror on every send, retry/backoff, automatic fallback | Phase 6 |
| **M7** | Cross-platform interop matrix (web↔web, web↔VD, VD↔VD, and with a nominated server in the mix), size/type/authorization/SSRF negative tests, lifecycle withdraw→restore→erase test, security review before any client use | Verification |

**Ground rules to carry into the epic doc:**

- **Do not invent an attachment envelope.** Use mdk's `create_imeta_tag`/`parse_imeta_tag`. The
  format is a cross-repo contract with VD.
- **Pin `mdk-core = "=0.8.0"` on both platforms and bump together.** Web and VD already agree;
  drift silently breaks cross-platform attachments (fails closed, but still broken).
- **Never route encrypted blobs through `PUT /media`** (BUD-05) — it rewrites bytes and destroys
  the AEAD.
- **The authenticated, conversation-scoped `GET` is a deliberate BUD-01 deviation.** Document it
  so nobody "fixes" it back to spec-conformant open reads.
- **Two-path MIME handling** (true type for images/pdf/txt/mp4; `application/octet-stream`
  escape hatch + our own magic-byte sniffing for Office/OpenDocument) is required, not optional —
  mdk's allowlist rejects docx/xlsx/pptx/odt outright.

**Parent EPIC ticket** — title:
`[EPIC] AD-101 — Add encrypted file attachments to client–lawyer chat`

```md
## 💡 Story

We need to let clients and lawyers attach files to their private chat so that a client can
send a document to their lawyer without leaving the platform or falling back to email. Files
are encrypted on the sender's device and can only be read by the two people in that
conversation — not by us, and not by whoever stores the file.

## 🛠️ Acceptance Criteria

- [ ] A user can attach a file (images, PDF, DOCX, TXT; up to 25 MB) to a chat message, see
      its upload progress, and retry a failed upload.
- [ ] The recipient sees the attachment inline for images and as a downloadable file
      otherwise, and both parties still see it after a page reload.
- [ ] The file leaves the device already encrypted: the stored blob is unreadable without
      being a participant in that conversation.
- [ ] Only signed-in MIL - Online users can upload. By default, chat attachments go only to
      our own storage — never to a user-configured third-party server — **unless the user has
      opted into nominating their own server (M8)**, in which case a copy still always lands in
      our storage via the mandatory mirror, so this guarantee holds either way.
- [ ] An oversized or unsupported file is refused with a clear message before any upload
      starts.
- [ ] An attachment sent from the MIL - Offline mobile app opens on the web app, and vice
      versa.

## 📜 Notes

- Sub-tickets M1–M8; see the build order in `webrtc/docs/chat-attachments/chat-attachments-epic.md`. M5 (the
  Blossom endpoints) is the only one touching `src-rust`, and M2/M5 are parallelisable.
- Built on Marmot's adopted `encrypted-media` spec, already implemented upstream in
  `mdk-core` 0.8 behind its `mip04` feature flag. **This closes an item AD-65 deliberately
  deferred.** That epic's own M1 notes recorded that `image`/`blurhash`/`fast-thumbhash` are
  non-optional in `mdk-core` 0.8.0 and already ship in our ~2.9 MB wasm — which is exactly why
  turning the media feature on now adds no new crates. It also retires the risk logged in
  `webrtc/docs/chat/chat-marmot-feasibility-plan.md` ("media files may complicate the WebAssembly build, so we
  turn them off for now"). Our vendored storage layer already persists the media keys.
- No third-party media server is being introduced: our existing Rust backend gains four Blossom
  endpoints and becomes the storage gatekeeper itself, which is how the `block/buzz` reference
  architecture works too. Both implementations management originally named were evaluated and
  don't fit (one is hosted SaaS, the other a desktop app with local-only storage); the plan
  records why, alongside four other options.
- Cross-platform: the attachment format is a cross-repo contract with VD-mobile, which already
  pins the same `mdk-core` version. Bump both together — drift fails closed (attachment won't
  render) rather than corrupting data, but it still breaks the feature.
- Office and OpenDocument types need a second code path: `mdk-core`'s MIME allowlist rejects
  docx/xlsx/pptx/odt, so those go through its `application/octet-stream` escape hatch with our
  own magic-byte validation. mp4 *is* on the allowlist.
- **⚠️ Separate blocker, not in this epic:** MLS has no multi-device support today, so one
  account signed into both the webapp and VD-mobile will break chat generally — not just
  attachments. Needs its own spike against Marmot's `features/multi-device.md` before both
  clients are used concurrently.
- **Decided by management:** blob retention is a short active window (~7 days), then withdrawn
  but recoverable for six months, then permanently erased — implemented at the application
  layer (a `withdrawn_at` flag), not GCS's own soft delete, which cannot reach a 6-month window.
  Deleting a chat message **blocks** (hides) the attachment rather than destroying it early; see
  M5 and Phase 6's "Lifecycle mechanics" for the mechanism.
- **Decided by management (M8):** any user, not just firms, may additionally nominate their own
  Blossom server for their attachments. Every attachment sent through a nominated server is
  still pulled into our own storage by our own backend, so retention, recovery and (for our
  copy) access control apply the same way regardless of which server was used. Full reasoning
  and the options that were eliminated: `webrtc/docs/chat-attachments/chat-attachments-blossom-server-choice.md`.

## 📚 Resources

- Epic doc: `webrtc/docs/chat-attachments/chat-attachments-epic.md` (build order, M1–M8)
- User-nominated-server feasibility assessment (M8):
  `webrtc/docs/chat-attachments/chat-attachments-blossom-server-choice.md`
- Predecessor epic: `webrtc/docs/chat/chat-marmot-epic.md` (AD-65), which deferred media
- Existing chat architecture: `webrtc/docs/chat/mls-chat-architecture.md`
- Marmot encrypted-media spec: https://github.com/marmot-protocol/marmot/blob/master/features/encrypted-media.md
- Blossom specification (BUD-01…BUD-12): https://github.com/hzrd149/blossom
- VD-mobile integration contract: `webrtc/docs/historical_docs/AUTO_DRAFTER_API.md`, `webrtc/docs/historical_docs/AUTO_DRAFTER_AUTH.md`
```

### Sub-tickets

```md
# M1 — Enable mdk-core's encrypted media and expose it through the WASM engine

## 💡 Story

We need the browser to be able to encrypt and decrypt an attachment using the chat's own
group keys, so a file can be protected by the same end-to-end encryption as the messages.
This is the crypto foundation every other ticket builds on; it ships no user-visible change.

## 🛠️ Acceptance Criteria

- [ ] `mdk-core` is built with its `mip04` feature and the wasm bundle still loads in both the
      browser and the VD WebView, with no new crates added to the build.
- [ ] The engine exposes `encryptAttachment` and `decryptAttachment`, plus a way to produce and
      read the `imeta` tag that describes an encrypted file.
- [ ] Messages carry their tags across the wasm boundary: `processMessage` and `getMessages`
      return them instead of discarding them, and `createMessage` accepts them.
- [ ] A Rust test encrypts → builds the tag → parses it → decrypts, recovering byte-identical
      plaintext; a second test does the same **after forcing a group epoch change**.
- [ ] The Jest wasm mock matches the new surface so the existing suite still runs.

## 📜 Notes

- `mdk-core` 0.8 already implements the Marmot `encrypted-media` spec; this ticket turns it on
  rather than writing crypto. Pin stays `=0.8.0` — a cross-repo contract with VD (M6).
- Media crates (`image`/`blurhash`/`fast-thumbhash`) are already non-optional in `mdk-core`
  0.8.0 and already in our ~2.9 MB wasm, per AD-65's M1 notes — hence no new dependencies.
- Set `generate_blurhash: false`: mdk still emits it for back-compat, but the current spec
  forbids it because a blurhash leaks the plaintext's appearance. Keep thumbhash.
- Do **not** invent a JSON attachment envelope inside message content. The `imeta` tag is the
  interoperable format and M6 depends on it.
- `imeta` field names here are mdk's `mip04-v2` set (`url`/`m`/`filename`/`x`/`n`/`v`), not the
  newer respec'd names. Follow mdk.

## 📚 Resources

- `webrtc/mls-wasm/src/lib.rs`, `webrtc/src/test/mlsWasmMock.ts`
- Marmot encrypted-media: https://github.com/marmot-protocol/marmot/blob/master/features/encrypted-media.md
```

```md
# M2 — Upload and fetch encrypted attachment blobs on Blossom

## 💡 Story

We need a way to put an encrypted file somewhere the recipient can retrieve it, so the
attachment itself travels outside the message while staying unreadable in transit and at rest.

## 🛠️ Acceptance Criteria

- [ ] Encrypted bytes upload to our own Blossom server, and the same bytes can be fetched back
      and verified against their hash.
- [ ] Chat attachments always go to the server configured for the app — never to a
      user-editable server list. **(This is this ticket's baseline; M8 later layers an
      opt-in user-nominated server on top of it — it does not change this ticket's own
      behavior, since M8's mirror is a separate call from the client to our own backend, not
      a change to how M2's upload path works.)**
- [ ] The upload authorization is scoped to one server and one file, and reveals nothing about
      the file's name or contents.
- [ ] An oversized file is rejected before any bytes are sent.

## 📜 Notes

- Factor the duplicated kind-24242 auth-event builder out of `NostrUtilsMan.ts` /
  `NostrUtilsExt.ts` first; all three call sites then share one implementation.
- Two existing behaviours are wrong for this use and must not be copied: the auth event's
  `content` currently embeds the plaintext filename, and no `server` tag is set (BUD-11 warns a
  token without one is valid on any server that accepts it).
- Add `CHAT_BLOSSOM_URL` to `src/config/api.ts` using the existing `readEnv` /
  `trimTrailingSlash` helpers, plus `VITE_CHAT_BLOSSOM_URL` in `.env.example`. `getServers()` is
  deliberately left alone — it is user-editable and unsuitable for privileged documents.
- Fetch via `fetch` into a `blob:` URL, never `<img src>`: browsers don't attach custom headers
  to image requests. Revoke the object URL on unmount.
- Mint a `t=get` auth event on download — M5 requires it.
- Never use `PUT /media` (BUD-05): the server rewrites bytes, which destroys the AEAD.
- **Superseded note, corrected by the M8 decision:** this ticket originally planned a client-side
  `mirrorEncryptedBlob(url, targetServer)` helper calling BUD-04 directly against a third-party
  server, built but left unused, on the reasoning that third-party mirroring was deliberately
  off. That reasoning no longer holds — Phase 6 decided any user may nominate a server, mirrored
  into our storage. **Do not build that client-side BUD-04 helper at all.** The shape that
  actually ships (in M8, not here) is different: the client calls **our own** backend's
  `PUT /media/mirror` (M5) with the nominated server's URL; our backend does the BUD-04 pull, not
  the client. M2 has no mirror-related work of its own — this note exists only so nobody
  resurrects the old client-side helper by memory of an earlier draft of this plan.

## 📚 Resources

- Blossom BUD-02 (upload), BUD-06 (preflight), BUD-11 (auth): https://github.com/hzrd149/blossom
```

```md
# M3 — Carry attachments through the MLS chat transport

## 💡 Story

We need an attachment to travel with its message from sender to recipient and to still be
there after a reload, so the chat behaves like any messaging app the user already knows.

## 🛠️ Acceptance Criteria

- [ ] A message can carry one or more attachments end to end, and they survive a page reload
      and a reconnect.
- [ ] A message with an attachment and no text works correctly, including the optimistic
      "sending" state resolving to the real message.
- [ ] An attachment added before the conversation handshake finishes is not lost.
- [ ] The WebSocket and NIP-17 transports still compile and behave unchanged.

## 📜 Notes

- Add `attachments?: ChatAttachment[]` to `ChatMessage` in `chatSocket.ts`. Additive, so the
  other transports are unaffected and `chatCache.ts` persists it with no change.
- `mlsChatSocket.ts`: widen `send`, replace the `pending: string[]` pre-handshake queue with a
  structured one, pass `imeta` tags into `createMessage`, and parse tags back in `toChatMessage`.
- **Fix a latent bug while here:** `useChat.ts` reconciles a pending send to its echo by
  comparing `body` strings. Attachment-only messages have an empty body and would all collide —
  match on body plus the first attachment's `plaintextSha256` (a content commitment, not a ciphertext hash — see the note in Phase 3).
- Upload happens in the UI layer *before* send, so a failed upload never produces a message
  pointing at a blob that isn't there.

## 📚 Resources

- `webrtc/src/components/Utils/mlsChatSocket.ts`, `webrtc/src/hooks/useChat.ts`
```

```md
# M4 — Add attachment compose and render UI to both chat surfaces

## 💡 Story

We need clients and lawyers to actually attach and open files, so a client can send a document
to their lawyer without leaving the platform or falling back to email.

## 🛠️ Acceptance Criteria

- [ ] A user can attach a file from either chat surface and see its progress through
      encrypting → uploading → sent, with a retry on failure.
- [ ] Images preview inline; every other type shows a filename, size and download action.
- [ ] A file that is too large or of an unsupported type is refused with a clear message
      before anything is uploaded.
- [ ] An attachment whose file is no longer retrievable shows an explicit failed state rather
      than a broken image.
- [ ] A received attachment the recipient has not explicitly saved shows a visible "not yet
      saved" marker, with a clear save action — this is not cosmetic: the whole lifecycle
      design (Phase 6) treats the recipient's own device as the durable copy, and our storage
      as a delivery window rather than an archive, so this is the only thing that closes the
      gap between what the design assumes and what a user would otherwise do (open, glance,
      move on, lose the file when the window closes).

## 📜 Notes

- **This ticket owns the "biggest risk in this design" from the feasibility doc** (`webrtc/docs/chat-attachments/chat-attachments-blossom-server-choice.md`, and Phase 6's lifecycle notes above): nothing before M4 makes a recipient actually keep a durable copy. Implement the explicit save action and unsaved-marker AC above as core scope, not a follow-up — deferring it ships a feature whose central assumption doesn't hold in practice yet.
- Build two reusable components (`AttachmentPicker`, `AttachmentBubble`) rather than inlining.
  The repo has 11 hand-rolled `<input type="file">` sites and no shared picker; this is the
  first one worth extracting.
- Mount in `Admin/Messages/LawyerMessages.tsx` (compose box ~`:534`, bubble ~`:462`) and the
  client chat drawer in `Client/Calendar/calendar.tsx` (~`:1334`).
- Allowed types: jpeg, png, pdf, txt, mp4, docx, xlsx, xls, pptx, odt. Caps: 25 MB, or 50 MB
  for mp4.
- For Office/OpenDocument files the authenticated MIME type is deliberately opaque, so pick the
  icon from the **filename extension** — it is covered by the AEAD, so it can be trusted.
- Show the thumbhash placeholder while an image decrypts.

## 📚 Resources

- Existing image helpers: `webrtc/src/components/Utils/imageUtils.ts`
```

```md
# M5 — Implement Blossom blob endpoints in the Actix backend

## 💡 Story

We need our own server to be the gatekeeper for stored files, so only our users can upload and
only the two people in a conversation can retrieve what was shared in it. This is what keeps
client documents in our own storage under our own retention rules.

## 🛠️ Acceptance Criteria

- [ ] Upload, preflight and download endpoints exist and store blobs in the configured bucket,
      keyed by content hash, returning byte-identical content on retrieval.
- [ ] Upload is rejected unless the request carries a valid, unexpired Nostr authorization
      signed by a **known MIL - Online user** and matching the bytes actually sent.
- [ ] Download is rejected unless the requester is the uploader or that uploader's peer in the
      conversation the file belongs to.
- [ ] The bucket is not publicly readable, downloads are served through the backend rather than
      redirected to storage, and no endpoint allows listing or enumerating blobs.
- [ ] Oversized uploads are refused before the body is read, and uploads are rate-limited
      per user.
- [ ] A `PUT /media/mirror` endpoint fetches a blob from a caller-supplied URL, verifies the
      fetched bytes' hash matches the request's authorization before writing to storage, and
      refuses loopback/link-local/private-range targets **and refuses to follow a redirect
      into one** — checking only the initial URL's host is not sufficient.
- [ ] A withdrawn blob (see lifecycle below) is refused on `GET` with an "unavailable" response
      even though the underlying GCS object still exists, and clearing the withdrawal makes it
      servable again with no storage-level operation.

## 📜 Notes

- **No new dependencies, and the storage layer already exists.** `services/storage.rs` (on main)
  already provides `build_client()` with GCS-interop config (custom endpoint + path-style + HMAC
  creds), `media_bucket()`, `document_bucket()` and `public_url()`. Reuse it — do not add a
  parallel abstraction. `.env` already has live GCS credentials and a bucket provisioned for this
  feature: `STORAGE_MESSAGING_BUCKET=autovisiondrafter-messaging-001`.
- Add a `messaging_bucket()` accessor for that var, and propagate the var to `.env.example`,
  `docker-compose.yaml` and CLAUDE.md's backend-env list, which already enumerate the others.
- ⚠️ Fix a latent bug while here: compose passes `${STORAGE_…:-}`, i.e. an **empty string**, and
  `std::env::var` returns `Ok("")` — so `unwrap_or_else` defaults never fire and `media_bucket()`
  is `""` in CI. Dormant only because no Postman collection hits the upload endpoints today; this
  ticket adds one that will. Guard with `.ok().filter(|s| !s.is_empty())` across all accessors.
- CI has no MinIO and no `STORAGE_*` in `.env.test`, so add a local-filesystem branch used when no
  endpoint is configured, letting `blossom.json` round-trip a blob without secrets or network.
- Reuse `authentication::global_auth::verify_signature` (`global_auth.rs:227`) — it is
  kind-agnostic NIP-01 verification, so it validates a kind-24242 event as-is. Layer the BUD-11
  checks on top (kind, `created_at`, `expiration`, `t` verb, `x` hash, `server` tag).
- Sensitive documents already must not use the user-facing Blossom/S3 toggle (CLAUDE.md); chat
  attachments follow that existing policy, which is why the bucket is config-fixed, not user-set.
- **The conversation-scoped download check is a deliberate deviation from BUD-01**, which
  mandates open reads and permissive CORS. Document it in-code so nobody "fixes" it back —
  it also means third-party Blossom clients cannot read our blobs, which is intended.
- Do not accept BUD-11's server-wide read grant; require a per-blob `x` tag.
- Stream the body; `JsonConfig` does not govern a raw `PUT`, so set a per-route `PayloadConfig`
  and hash while streaming. The server sees ciphertext, so its cap is the plaintext cap plus the
  16-byte AEAD tag.
- Blossom expects bare status codes plus an optional `X-Reason` header, which conflicts with the
  repo's mandated `{error, code, details}` JSON. Emit both and comment why.
- `blobs` table (owner user_id, sha256, size, mime, uploaded_at, **`withdrawn_at` nullable
  timestamp** — see lifecycle note below) must be mirrored into `webrtc/db/dump.sql` as well as
  a migration — CI loads only `dump.sql`. Check the allocation table in
  `webrtc/docs/Change-Code-docs.md` before claiming a migration number.
- **Clarifying the "peer in the conversation" check, since `blobs` has no per-attachment
  conversation reference and shouldn't need one:** this is a 1:1-chat platform, so there is at
  most one `conversations` row per user pair. The read-authorization check is therefore just
  "does a `conversations` row exist between the requester and the blob's owner" — not "which
  specific conversation was this attachment sent in." A lawyer with attachments across several
  client conversations doesn't need per-attachment conversation tagging for this to be correct;
  it would only start to matter if the platform ever supported group chat or a user could be in
  more than one conversation with the same counterpart.
- Postman's sandbox can't do Schnorr signing, so pre-compute fixture auth events and cover the
  negative cases (expired, wrong verb, wrong hash, unknown pubkey, wrong conversation) in Rust
  unit tests.
- **The lifecycle, end to end (this is the one authoritative version — see also Phase 6's
  "Lifecycle mechanics" for the full reasoning):** the messaging bucket carries a **6-month
  *unlocked* GCS retention policy** (CMEK `messaging-bucket-key`, 7-day soft delete on top, per
  the architecture chart) — but that GCS-level policy exists only as a backstop that makes early
  *hard* deletion physically impossible, even by mistake. It is **not** the mechanism the app
  uses day to day. The actual withdraw/restore/erase behavior lives entirely in the `blobs`
  row's `withdrawn_at` column: **withdrawal** sets it (no GCS call, object untouched);
  **restoration** clears it (no GCS call); **permanent erasure at 6 months** is a lifecycle rule
  on object age or a sweeper worker if it must key off withdrawal time instead of upload time.
  Do **not** reach for GCS's own soft delete to implement any of this — its window caps at 90
  days and Google's own docs say lifecycle rules cannot purge soft-deleted objects. Treat message
  deletion as **blocking** (RA 10173's own term), not destruction: tombstone the row so the
  conversation-scoped `GET` refuses it, never attempt a `DELETE` against the bucket (the
  retention policy would reject it anyway while still in force), and do not attempt
  crypto-shredding (MIP-04 keys are derived per-epoch, not per-file, so it would take out
  unrelated attachments). Log both withdrawal and erasure to `audit_logs` (new category needs
  the `CHECK` updated in both the migration and `dump.sql`, or the write silently drops).
- **`PUT /media/mirror` (BUD-04) is new scope added for Phase 6 (M8), but belongs in this
  ticket** since it's the same route family and the same auth/storage code path. It takes a
  URL, fetches it, verifies the fetched bytes' sha256 against the request's `x` tag, and writes
  the result into `messaging_bucket()` exactly like a direct upload would. **SSRF-guard it
  before it ships** — reject requests to loopback/link-local/RFC 1918 targets and refuse to
  follow a redirect into one, mirroring `blossom-server`'s own BUD-04 protection. This one
  endpoint is what turns "some other server holds a copy" into "our copy exists," for both our
  own default doorway (used defensively, e.g. resuming a failed direct upload) and M8's
  user-nominated servers (used on every send).
- Endpoint paths follow the chart: `PUT /media/upload`, `HEAD /media/upload`,
  `GET /media/{sha256_ext}`. Note these sit adjacent to BUD-05's `PUT /media` transcode endpoint,
  which we deliberately do not implement — document that in-code so the two aren't conflated.
- **Bucket name: `autovisiondrafter-messaging-001`** (the `.env` value is authoritative; the
  architecture diagram's `autodrafter-messaging` is shorthand and should be corrected there).
  Default the `messaging_bucket()` fallback to this exact string.

## 📚 Resources

- `.github/instructions/error-handling.instructions.md`, `webrtc/postman/README.md`
- GCS S3 interoperability: https://docs.cloud.google.com/storage/docs/interoperability
```

```md
# M6 — Add attachment support to MIL - Offline mobile

## 💡 Story

We need the mobile app to send and open the same attachments as the web app, so a client on
their phone and a lawyer at a desk are in one conversation with one set of files.

## 🛠️ Acceptance Criteria

- [ ] A file attached on mobile is uploaded encrypted and opens correctly on the web app.
- [ ] An attachment sent from the web app opens correctly on mobile.
- [ ] Attachments persist across app restarts.
- [ ] The same type and size rules as the web app are enforced, with the same messages.

## 📜 Notes

- No new infrastructure: the Blossom endpoints live on the backend VD already authenticates
  against, so reuse `auth::http::base_url()` and `auth::http::client()` (already configured to
  accept the dev mkcert certificate).
- Native Rust makes this easier than the web path — `mdk-core` is called directly with no wasm
  bridge. Add `features = ["mip04"]` to the existing `mdk-core = "=0.8.0"`.
- New `src-tauri/src/mls_chat/media.rs` (`session.engine().media_manager(...)`) and
  `src-tauri/src/blossom.rs`. For signing, follow `auth/crypto.rs::build_signed_login`, which
  already Schnorr-signs an arbitrary-kind NIP-01 event.
- `mls_chat/send.rs::send_message` builds its kind-9 rumor with no tags, exactly like the web
  path did — add `imeta` tags there, and surface `tags` on `MessageDto` in `types.rs`.
- **Keep the `mdk-core` pin identical to the web app and bump both together.** Drift fails
  closed (the attachment won't render) rather than corrupting data, but the feature still breaks.
- Storage is a bonus here, not a gap: `mdk-sqlite-storage` with the SQLCipher key from
  `mls_chat/key.rs::derive_db_key` keeps the media keys encrypted at rest — better than the web's
  plaintext IndexedDB snapshot.
- Add `tauri://localhost` to the backend's CORS allowed origins for the new routes.
- **Scope note on M8 (user-nominated servers): out of scope for this ticket.** This plan's M8
  covers the web settings screen only; VD-mobile has no server-nomination UI in this phase and
  always uses the default backend doorway. This ticket is the shared contract the VD team
  tracks (the `imeta`/attachment format, the mip04 pin, the endpoint shape) — whether and when
  VD-mobile gets its own nomination UI is the VD team's own scoping decision, made on their
  side, not something this plan schedules for them.

## 📚 Resources

- `webrtc/docs/historical_docs/AUTO_DRAFTER_API.md`, `webrtc/docs/historical_docs/AUTO_DRAFTER_AUTH.md`
- VD repo: `mil-offline/src-tauri/src/mls_chat/`, `.../auth/`
```

```md
# M8 — Let users nominate their own Blossom server

## 💡 Story

Some firms want their client attachments to also pass through infrastructure they run
themselves, not only ours. We let any user add their own Blossom server in settings, the way
they already add relays — without giving up our retention, our recovery window, or our
control over what actually gets stored, because every attachment sent through a nominated
server still lands in our storage too.

## 🛠️ Acceptance Criteria

- [ ] A user can add a Blossom server address in settings; it is checked with a real round
      trip (not just a syntax check) before it is accepted, and a server that fails the check
      is rejected with a clear reason.
- [ ] A non-HTTPS server address is rejected outright.
- [ ] Once a server is nominated, that user's attachments upload to it, and a copy still
      reaches our own storage automatically — the recipient's experience is unchanged whether
      or not their counterparty nominated a server.
- [ ] If fetching the copy into our storage fails, the message still sends; the fetch is
      retried in the background and never surfaces as a send failure.
- [ ] If the upload to the nominated server itself fails, the app falls back to our own
      default server automatically rather than blocking the user.
- [ ] A user can see which server is active and restore the default with one action.
- [ ] Switching servers as an nsec (non-extension) user actually works and produces a signed
      event — see the `makePreferred` bug below. This is a hard blocker, not a nice-to-have:
      MLS chat requires nsec login, so every chat user hits this path.

## 📜 Notes

- **Decided: reuses the existing `Servers.tsx` / kind-10063 server list**
  (`src/components/ProfileSettings/components/Servers.tsx`, `getServers()`/`fetchServers()` in `NostrUtilsGlobal.ts`, `makeServerPreferred()` in the
  `NostrStates.tsx` Zustand store, wrapped by a local `makePreferred()` in `Servers.tsx`) rather than adding a
  chat-specific setting. **This is a real policy reversal, not just UI reuse, and must be
  called out in the ticket description when filed**: today's house policy and on-screen copy
  both say this list only affects profile picture/banner storage and chat deliberately ignores
  it (CLAUDE.md, `webrtc/docs/chat-attachments/chat-attachments-blossom-server-choice.md`'s client-work section). Under this
  decision, a user who already nominated a server for their profile picture will find chat
  attachments now routed there too, the moment this ships — with no separate opt-in. Update the
  settings screen's copy to say so explicitly before shipping, and add this as a release-notes
  line, not just a code change.
- **Fix `makeServerPreferred` (`NostrStates.tsx`) before this ships.** Per the technical appendix in
  `webrtc/docs/chat-attachments/chat-attachments-blossom-server-choice.md`: it currently calls the NIP-07 publish path
  directly, bypassing the store's signer branch, and the failure is only `console.error`'d — so
  it silently does nothing for nsec users. Since MLS chat requires nsec login, this bug blocks
  every chat user from actually switching servers, not an edge case.
- Depends on M2 (client upload/fetch), M4 (attach/render UI — separate from this ticket's own
  settings-screen changes to `Servers.tsx`) and M5's `PUT /media/mirror` route. Sequence after
  the core feature ships — see the build order note above; do not start this in parallel with
  M1–M5.
- **No periodic re-verification of a nominated server in v1.** Add-time verification proves the
  server worked at the moment it was added; nothing re-checks it afterward. A server that goes
  bad later only surfaces through failed per-attachment mirrors (retried with backoff, logged,
  never surfaced as a send failure per the AC above) — there is no health-check loop or
  "your server appears to be down" notification. Worth a line in the settings UI copy so this
  isn't assumed to exist; a follow-up ticket if proactive detection turns out to matter.
- **Web only in this phase.** VD-mobile is not in scope for this ticket — it has no
  server-nomination UI and always uses the default backend doorway (see M6's scope note). If
  the mobile team decides they want parity, that is their own ticket to scope; this plan does
  not schedule it for them, since M6's work is tracked by the VD team independently of this
  epic's own build order.
- **Send path**: client uploads once to the nominated server (BUD-02), then calls our own
  `PUT /media/mirror` (M5) with that URL, reusing the same signed kind-24242 token. Our backend
  is the BUD-04 pull target; the nominated server is the source.
- **Add-time verification must run server-side.** A client-side ping tests the wrong network
  path — the real fetch later runs from our infrastructure, not the user's browser. Upload a
  disposable test blob from the client, then have our backend perform a real `HEAD /upload`
  preflight plus a real `PUT /mirror` against it; only save the server if that round trip
  succeeds.
- **Never block message send on the mirror.** Retry with backoff, log failures, and treat the
  sender's job as done once their own upload to the nominated server succeeds.
- **SSRF protection in `PUT /media/mirror` (built in M5) is a hard prerequisite for this
  ticket**, not an enhancement — this is the first place our backend fetches a URL supplied by
  an ordinary, unvetted user.
- **Open UX question to resolve before this ships**: what a recipient's client shows if it
  requests an attachment in the window between "sender's upload succeeded" and "our mirror has
  landed" — wait/poll, fetch the nominated server directly (re-introduces the reachability
  problem for the recipient), or a transient "still arriving" state. See Phase 6 in the plan
  for the full framing; this needs a product decision, not just an engineering default.
- **The conversation-scoped read check does not apply to the nominated server's own copy** —
  only to ours. This is a known, accepted gap (the file is sealed either way), but the settings
  UI copy should not imply the nominated server enforces the same access control we do.
- Any user may nominate a server — no role restriction. This was a deliberate, load-bearing
  choice: it is *why* mirroring must be mandatory rather than optional (an unrestricted
  population makes a credential-based "write directly into our bucket" design unworkable — see
  `webrtc/docs/chat-attachments/chat-attachments-blossom-server-choice.md`'s "routes not taken" for the elimination). Do not
  narrow this to lawyer/paralegal-only without checking back — it would reopen options this
  design deliberately closed off, but that reopening is not automatic just because narrowing
  seems safer.
- Cross-user server discovery is new: `fetchServers()` in `NostrUtilsGlobal.ts` only reads the
  logged-in user's own kind-10063 list today. Reading a peer's list (to know which server their
  attachments came from) needs a new variant.
- Publish the one-page setup guide referenced in the feasibility doc alongside this ticket —
  covering the three `blossom-server` settings traps (default 1-week pruning, MIME allowlist
  rejecting our ciphertext, image-optimization corrupting sealed files).

## 📚 Resources

- `webrtc/docs/chat-attachments/chat-attachments-blossom-server-choice.md` — full feasibility writeup, the
  options considered and eliminated, and the pros/cons management weighed
- Blossom BUD-03 (server lists), BUD-04 (mirror), BUD-06 (preflight): https://github.com/hzrd149/blossom
- `hzrd149/blossom-server` config reference (what we'd point a nominating user at)
```

```md
# M7 — Verify cross-platform interop and complete a security review

## 💡 Story

Before any real client document goes through this, we need evidence that attachments work in
every direction between our two apps and that the protections we claim actually hold.

## 🛠️ Acceptance Criteria

- [ ] Attachments verified in all four directions: web→web, web→mobile, mobile→web,
      mobile→mobile, each surviving a reload or app restart.
- [ ] Negative tests pass: unauthenticated download refused; download by a third party who is
      not in the conversation refused; oversized upload refused; a file renamed to `.docx`
      whose bytes are not a document refused.
- [ ] Confirmed by inspection that the uploaded body is ciphertext, that no filename appears in
      the upload authorization, and that the storage bucket is not publicly readable.
- [ ] The review records which of the house storage design's Problem-B mitigations (uniform
      bucket-level access, Cloud Audit Logs, CMEK, narrow superadmin IAM) were actually applied
      to the messaging bucket, rather than assumed.
- [ ] With a nominated server configured (M8): sending an attachment still produces a working
      copy in our own storage, a server that fails add-time verification is rejected, a mirror
      fetch pointed directly at a loopback/private-range/internal address is refused, **the same
      fetch pointed at an innocuous-looking public URL that 302-redirects into one of those
      ranges is also refused** (checking only the initial host is the common way SSRF guards
      quietly fail), and a nominated server going offline mid-conversation still lets the
      recipient retrieve the file from our mirrored copy.
- [ ] A withdraw → restore → erase cycle on a test blob behaves as designed: withdrawn is
      refused on `GET` but the GCS object still exists; restoring makes it servable again with
      no storage call; erasure at the lifecycle boundary actually removes the object.
- [ ] A written security review is signed off before the feature is enabled for any real client.

## 📜 Notes

- Add a `verify:mls-media` script alongside the existing `verify:mls-relay` family — two
  engines, real relays, real server, assert byte-identical plaintext. Live-network, so not part
  of `npm test`.
- The reload test is the one most likely to regress: this codebase has already shipped and fixed
  a history-disappears-on-reload bug (`webrtc/docs/chat/persistence-explained.txt`).
- **Known gap to state explicitly in the review, not to fix here:** MLS has no multi-device
  support, so one account signed into both apps at once will break chat generally. Needs its own
  spike against Marmot's `features/multi-device.md`.
- Also record in the review: blob existence, size and upload time remain visible to our own
  server (an audit log we now own and must protect). Mirroring is no longer categorically
  disabled — M8 makes `PUT /media/mirror` a real, load-bearing feature — so this line changes
  to: record that mirroring is restricted to our own backend as the *puller*, that it is
  SSRF-guarded, and that the only mirror sources are servers users explicitly nominated for
  their own account.
- State explicitly that chat attachments are immune to the house storage design's "Problem B"
  (broad superadmin `storage.objects.get` making private documents readable) because the stored
  bytes are ciphertext the server holds no key for — unlike every other path on that storage map.
  It is the strongest argument for this design, and it generalises to the other paths if they
  ever adopt E2E encryption.

## 📚 Resources

- `webrtc/docs/chat/mls-chat-architecture.md` §3 (known gaps)
- `webrtc/docs/storage/mil-online-storage-architecture.md` (house storage design; Problem B)
- Marmot multi-device: https://github.com/marmot-protocol/marmot/blob/master/features/multi-device.md
```

---

## Verification

1. `cd webrtc/mls-wasm && cargo test` — Rust unit tests for the new engine methods: encrypt →
   `imetaTag` → `parse` → decrypt round-trip, and a round-trip **after forcing an epoch
   advance**, which is the case the epoch-hint path exists for and the one most likely to
   regress.
2. `npm run build:mls`, then `npx tsc --noEmit` and `npm run lint`.
3. `npm test` — Jest over `mlsChatSocket`/`useChat` with the extended `mlsWasmMock`. Cover
   specifically: attachment-only message (empty body) reconciles to the right pending entry,
   and an attachment queued before the handshake completes survives the flush.
4. Add a manual verification script alongside the existing
   `npm run verify:mls-relay` family (`webrtc/package.json`) — `verify:mls-media`: two
   engines, real relays, real Blossom server, send an attachment one way and assert the other
   side decrypts to byte-identical plaintext. The existing scripts are the precedent for
   "needs live network, not in `npm test`."
5. **Manual, two browsers, `VITE_CHAT_TRANSPORT=mls`** (already set in `webrtc/.env`; note
   `.env.example` still defaults to `websocket`). Log in as a client and a lawyer, send an
   image and a PDF each way. Then the reload test that matters: hard-refresh both and confirm
   attachments still render from the IndexedDB snapshot — the persistence bug class this
   codebase already hit once (`webrtc/docs/chat/persistence-explained.txt`).
6. **Fetch fallback (corrected — this used to describe a multi-server BUD-03 list, which M2
   explicitly does not use for chat):** the actual fallback is two-tier — try the `imeta` tag's
   `url` first, then fall back to `{CHAT_BLOSSOM_URL}/{sha256}`. Test by pointing an `imeta`
   `url` at a bogus host and confirming the attachment still renders from our own server. A
   server that doesn't implement a given BUD must produce a logged warning, never a failed
   fetch.
7. Confirm in DevTools → Network that the uploaded body is ciphertext, not the file: the
   request payload must not contain the plaintext's magic bytes, and the auth event's
   `content` must not contain the filename.
8. **Server-side (Phase 5), once stood up:**
   - `curl` an unauthenticated `PUT /upload` → must be rejected. A kind-24242 event with an
     `expiration` in the past, a `t` verb of `get` instead of `upload`, or an `x` tag that
     doesn't match the posted bytes → each must be rejected individually. These are the four
     checks BUD-11 requires and the ones most likely to be quietly missing.
   - Verify the stored object appears in the GCS bucket keyed by its ciphertext sha256, and
     that `GET /<sha256>` returns byte-identical content (`sha256sum` the download).
   - Verify the bucket itself is **not** publicly readable and that `GET` is proxied rather
     than 302-redirected to a storage URL.
   - Confirm `PUT /media` and `GET /list/<pubkey>` are disabled or absent.
   - **Read-path authorization:** a `GET` with no auth header → rejected. A valid `t=get` event
     signed by a *third* user who is not a party to that conversation → rejected. A `t=get`
     event whose `x` tag names a different blob → rejected. The conversation peer → succeeds.
   - **Caps:** a file one byte over its tier is refused client-side before encryption; a
     hand-rolled `curl` upload over the cap is refused from `Content-Length` before the body is
     read; an upload with no `Content-Length` gets `411`.
   - **Office types:** a `.docx` is accepted; a file renamed to `.docx` whose bytes are not a
     ZIP container is refused by our own sniffing, since mdk's escape hatch checks nothing.
9. **Phases 1–4 touch no backend code.** The Rust changes, the migration, and the
   `blossom.json` collection all belong to Phase 5. Keep them in separate commits so the
   client work can merge while the server is still being stood up.
10. **Nominated server, end to end (Phase 6 / M8):** add a `blossom-server` instance pointed at
    a scratch GCS bucket (or local filesystem backend) as the "nominated" server. Add it in
    settings and confirm add-time verification runs a real round trip, not a syntax check.
    Send an attachment through it and confirm a copy lands in *our* messaging bucket via the
    mirror, independent of whether the recipient's client can reach the nominated server at
    all. Then kill the nominated server mid-session and confirm sends still succeed (via
    automatic fallback) and previously-mirrored attachments still open.
11. **Lifecycle cycle (Phase 6 / M5):** on a test blob, trigger withdrawal and confirm `GET`
    refuses it while the GCS object still exists (check the bucket directly, not just the
    API); clear the withdrawal and confirm it's servable again with no storage-side call in
    between; run the erasure path (lifecycle rule or sweeper, whichever was implemented) and
    confirm the object is actually gone from the bucket, with both transitions present in
    `audit_logs`.
