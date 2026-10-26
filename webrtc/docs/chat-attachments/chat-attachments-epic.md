# Encrypted File Attachments for Client–Lawyer Chat: Epic and Tickets (AD-101)

Build plan for adding file attachments to the 1:1 client↔lawyer chat over the MLS/Marmot
transport chosen in `../chat/chat-marmot-decision.md` and shipped in `../chat/chat-marmot-epic.md`
(AD-65). Scope is the async client↔lawyer chat only — the in-room `ChatSidebar`, the NIP-17 DM
transport, and the other five media call sites (profile pics, screening images, payment proofs,
pro-bono docs) are untouched. Attachments are encrypted client-side using the group's own MLS
key material, uploaded as opaque ciphertext to a Blossom server we operate ourselves, and
referenced from the message via a Marmot `imeta` tag. The same feature ships to both the web
app and MoreInLaw - Offline (VD-mobile, Tauri), which already shares the MLS toolkit.

## Why a separate epic

AD-65's own M1 notes explicitly deferred this: *"Media (images/files) is a later product
phase."* Those notes also recorded, as a cost at the time, that `image`/`blurhash`/
`fast-thumbhash` are non-optional in `mdk-core` 0.8.0 and already ship in our wasm bundle
(~2.9 MB release) — which turns out to be exactly why this epic can turn media on without
adding a single new dependency. This epic owns everything that deferral left out: the media
crypto itself, the storage side (a private Blossom server backed by GCS), and cross-platform
parity with VD, without reopening AD-65's shipped transport/persistence work.

## Ground rules / decisions carried in

- **No third-party Blossom server.** "Blossom server" is a role — a handful of HTTP endpoints
  (`PUT /upload`, `GET /<sha256>`, `HEAD /upload`) — not a product to install. Our existing
  Actix backend gains those routes and becomes the Blossom server itself, the same way
  `block/buzz`'s `buzz-media` crate does inside its own axum service. This was decided after
  evaluating eight options (two named by management, six found during research); see M5's Notes
  and the underlying plan for the full comparison. The deciding factors were that only our own
  backend can check "is this uploader one of our users?" against the live `users` table, and
  that MoreInLaw - Offline already authenticates against this same backend with no separate
  integration contract needed.
- **The GCS storage layer already exists — extend it, don't re-invent it.** `src-rust/src/components/services/storage.rs` (merged from `main`) already builds an S3-compatible client against GCS's interop endpoint (custom `endpoint_url` + `force_path_style(true)` + HMAC credentials, selected purely by env var) and already exposes `media_bucket()`/`document_bucket()`/`public_url()`. `webrtc/.env` already carries live credentials and a bucket earmarked for this feature, `STORAGE_MESSAGING_BUCKET=autovisiondrafter-messaging-001`. M5 adds one `messaging_bucket()` accessor to this file; it does not introduce a new storage abstraction. This also matches existing house policy (CLAUDE.md): sensitive documents always go through this S3-compatible layer, never the user-facing Blossom/S3 toggle in `Servers.tsx`.
- **Never invent an attachment envelope.** Use mdk's `create_imeta_tag`/`parse_imeta_tag`
  (Marmot's adopted `encrypted-media` spec, `mip04` in `mdk-core` 0.8). This is a cross-repo
  wire-format contract with VD-mobile, not an internal implementation detail.
- **Pin `mdk-core = "=0.8.0"` on both platforms and bump together.** Web and VD already agree on
  this version. A version drift fails closed (the attachment silently won't render) rather than
  corrupting data, but it still breaks the feature across platforms.
- **Authenticated, conversation-scoped `GET` — a deliberate deviation from BUD-01.** The spec
  mandates open, unauthenticated reads. Because we run our own server, we instead require a
  signed request and additionally check that the requester is a party to the conversation the
  blob belongs to — stronger than the `block/buzz` reference architecture, which authenticates
  reads but only checks relay-wide membership. Document this deviation in-code; it is
  intentional, not a bug to "fix" back to spec conformance later.
- **Never route encrypted blobs through `PUT /media`** (BUD-05) — the server-side transcode
  rewrites bytes and destroys the AEAD.
- **No mirroring to third-party servers.** Every mirror is a copy of privileged material outside
  our retention control, and Blossom's `DELETE` never reaches a mirror.
- **Two-path MIME handling is required, not optional.** `mdk-core`'s allowlist covers images,
  PDF, TXT and MP4 but rejects every Office/OpenDocument type outright. Those go through mdk's
  `application/octet-stream` escape hatch with our own extension + magic-byte validation, since
  the escape hatch means mdk validates nothing.
- **Size caps: 25 MB general, 50 MB for MP4.** Driven by Blossom having no resumable/chunked
  upload at all (one request, one failure restarts from zero) and by WASM memory pressure on
  mobile browsers — not by storage capacity, which is not the binding constraint.
- **Retention and deletion: decided, with one design question still open.** The messaging bucket
  carries a **6-month unlocked retention policy** (CMEK, 7-day soft delete). While a retention
  policy is in force GCS will not delete or replace an object, so **message deletion means
  *blocking*, not destruction** — which is a remedy the Philippine DPA IRR §34 names in its own
  right, alongside removal and destruction. Keep the policy **unlocked** (a locked policy can only
  ever be extended). Against sector norms 6 months is *short*, not long — US bar guidance sits at
  5–7 years, UK at 6+, and CPRA Canon III §56 imposes a **turn-over** duty on termination, not a
  destruction one — so the risk to watch is under-retention against professional duty, not
  over-retention. Two obligations follow that the current design lacks: make blocking *real*
  (tombstone the blob row so the authenticated `GET` refuses it, don't just stop rendering it), and
  **record disposal as evidence**, which ISO/IEC 27002:2022 A.8.10 expects. A written **disposition
  authority** (record class → retention → disposition action → destruction method) is also required
  by ISO 15489 / A.5.33 and does not yet exist; an infra default is not a decision on record.
- **⚠️ Open design question, decide before M1 freezes the wasm surface: per-attachment content
  keys.** Today MIP-04 derives each file key from the group's *epoch* exporter secret, so
  cryptographic erasure is epoch-granular — destroying one file's key destroys every attachment
  from that epoch. A per-file random key wrapped under the epoch secret would give a discrete,
  loggable destruction event, and our client-side-only encryption satisfies NIST SP 800-88's
  central precondition for Cryptographic Erase (plaintext never written to the media) unusually
  cleanly. **But it deviates from mdk's `imeta` format and therefore from the cross-repo contract
  with VD**, so it is a joint decision with that team, not a unilateral M5 change. Without it we
  fail OWASP Top 10 Privacy Risks **P6** on its "or upon request" limb. Note ASVS does *not* require
  deletion-on-demand (4.0.3 §8.3.2 was dropped in 5.0's V14); cite P6 for that, and ASVS §14.2.7
  (L3) for scheduled retention-based deletion, which the lifecycle rule arguably satisfies.
- **Open item not resolved by this epic:** MLS's lack of multi-device support, which this epic's own
  scenario (one account, two apps) will surface but which is a pre-existing gap in the whole chat.

## Build order

`M1 (wasm media)` → `M2 (Blossom client)` + `M5 (Blossom server)` → `M3 (transport)` →
`M4 (UI)` → `M8 (nominated Blossom server)` → `M6 (VD-mobile parity)` →
`M7 (interop + security review)`.

M2 and M5 are independent and parallelisable once M1 lands; M5 is the only ticket touching
`src-rust`. M8 builds on the core upload/fetch path M2/M5 shipped — it lets a user nominate
their own Blossom server for uploads while our backend still mirrors a copy into our own
storage, so it can't start before M2/M5 land; see
`chat-attachments-blossom-server-choice.md` for the design rationale.

---

```md
# [EPIC] AD-101 — Add encrypted file attachments to client–lawyer chat
## 💡 Story
We need to let clients and lawyers attach files to their private chat so that a client can send a document to their lawyer without leaving the platform or falling back to email. Files are encrypted on the sender's device and can only be read by the two people in that conversation — not by us, and not by whoever stores the file.
## 🛠️ Acceptance Criteria
- [ ] A user can attach a file (images, PDF, DOCX, TXT; up to 25 MB) to a chat message, see its upload progress, and retry a failed upload.
- [ ] The recipient sees the attachment inline for images and as a downloadable file otherwise, and both parties still see it after a page reload.
- [ ] The file leaves the device already encrypted: the stored blob is unreadable without being a participant in that conversation.
- [ ] Only signed-in MoreInLaw - Online users can upload, and chat attachments go only to our own storage — never to a user-configured third-party server.
- [ ] An oversized or unsupported file is refused with a clear message before any upload starts.
- [ ] An attachment sent from the MoreInLaw - Offline mobile app opens on the web app, and vice versa.
## 📜 Notes
- Sub-tickets M1–M8; see the build order above. M5 (the Blossom endpoints) is the only one touching `src-rust`, and M2/M5 are parallelisable. M8 (letting a user nominate their own Blossom server) builds on top of M2/M5's core upload/fetch path.
- Built on Marmot's adopted `encrypted-media` spec, already implemented upstream in `mdk-core` 0.8 behind its `mip04` feature flag. This closes an item AD-65 deliberately deferred — that epic's own M1 notes recorded the media crates as already non-optional in our wasm bundle, which is exactly why enabling them now adds no new dependencies. It also retires the risk logged in `chat-marmot-feasibility-plan.md` ("media files may complicate the WebAssembly build, so we turn them off for now"). Our vendored storage layer already persists the media keys.
- No third-party media server is being introduced: our existing Rust backend gains four Blossom endpoints and becomes the storage gatekeeper itself, matching how the `block/buzz` reference architecture works. Both implementations management originally named were evaluated and don't fit (one is hosted SaaS, the other a desktop app with local-only storage).
- The GCS storage layer for this is already in place: `services/storage.rs` (from `main`) already does GCS-interop config, and `.env` already has live credentials plus a bucket earmarked for this feature (`STORAGE_MESSAGING_BUCKET`). M5 extends that file rather than building storage from scratch.
- Cross-platform: the attachment format is a cross-repo contract with VD-mobile, which already pins the same `mdk-core` version. Bump both together — drift fails closed rather than corrupting data, but it still breaks the feature.
- Office and OpenDocument types need a second code path: `mdk-core`'s MIME allowlist rejects docx/xlsx/pptx/odt, so those go through its `application/octet-stream` escape hatch with our own magic-byte validation. MP4 *is* on the allowlist.
- **⚠️ Separate blocker, not in this epic:** MLS has no multi-device support today, so one account signed into both the webapp and VD-mobile will break chat generally — not just attachments. Needs its own spike against Marmot's `features/multi-device.md` before both clients are used concurrently.
- **Retention decided:** 6-month unlocked policy on the messaging bucket, so message deletion means *blocking* rather than destruction — a remedy the Philippine DPA IRR §34 names in its own right. Against sector norms (US 5–7 years, UK 6+, CPRA Canon III §56's turn-over duty) 6 months is short, so the risk to watch is under-retention against professional duty, not over-retention. Still owed: a written disposition authority, disposal logging, and a real tombstone.
- **Still open, decide before M1 freezes the wasm surface:** whether to adopt per-attachment content keys so cryptographic erasure is per-file instead of per-epoch. Deviates from mdk's `imeta` format, so it's a joint decision with the VD team.
## 📚 Resources
- Predecessor epic: ../chat/chat-marmot-epic.md (AD-65), which deferred media
- Existing chat architecture: ../chat/mls-chat-architecture.md
- Marmot encrypted-media spec: https://github.com/marmot-protocol/marmot/blob/master/features/encrypted-media.md
- Blossom specification (BUD-01…BUD-12): https://github.com/hzrd149/blossom
- VD-mobile integration contract: ../historical_docs/AUTO_DRAFTER_API.md, ../historical_docs/AUTO_DRAFTER_AUTH.md
```

---

```md
# M1 — Enable mdk-core's encrypted media and expose it through the WASM engine
## 💡 Story
We need the browser to be able to encrypt and decrypt an attachment using the chat's own group keys, so a file can be protected by the same end-to-end encryption as the messages. This is the crypto foundation every other ticket builds on; it ships no user-visible change.
## 🛠️ Acceptance Criteria
- [ ] `mdk-core` is built with its `mip04` feature and the wasm bundle still loads in both the browser and the VD WebView, with no new crates added to the build.
- [ ] The engine exposes `encryptAttachment` and `decryptAttachment`, plus a way to produce and read the `imeta` tag that describes an encrypted file.
- [ ] Messages carry their tags across the wasm boundary: `processMessage` and `getMessages` return them instead of discarding them, and `createMessage` accepts them.
- [ ] A Rust test encrypts → builds the tag → parses it → decrypts, recovering byte-identical plaintext; a second test does the same after forcing a group epoch change.
- [ ] The Jest wasm mock matches the new surface so the existing suite still runs.
## 📜 Notes
- `mdk-core` 0.8 already implements the Marmot `encrypted-media` spec; this ticket turns it on rather than writing crypto. Pin stays `=0.8.0` — a cross-repo contract with VD (M6).
- Media crates (`image`/`blurhash`/`fast-thumbhash`) are already non-optional in `mdk-core` 0.8.0 and already in our ~2.9 MB wasm, per AD-65's M1 notes — hence no new dependencies.
- Set `generate_blurhash: false`: mdk still emits it for back-compat, but the current spec forbids it because a blurhash leaks the plaintext's appearance. Keep thumbhash.
- Do not invent a JSON attachment envelope inside message content. The `imeta` tag is the interoperable format and M6 depends on it.
- `imeta` field names here are mdk's `mip04-v2` set (`url`/`m`/`filename`/`x`/`n`/`v`), not the newer respec'd names. Follow mdk.
## 📚 Resources
- webrtc/mls-wasm/src/lib.rs, webrtc/src/test/mlsWasmMock.ts
- Marmot encrypted-media: https://github.com/marmot-protocol/marmot/blob/master/features/encrypted-media.md
```

```md
# M2 — Upload and fetch encrypted attachment blobs on Blossom
## 💡 Story
We need a way to put an encrypted file somewhere the recipient can retrieve it, so the attachment itself travels outside the message while staying unreadable in transit and at rest.
## 🛠️ Acceptance Criteria
- [ ] Encrypted bytes upload to our own Blossom server, and the same bytes can be fetched back and verified against their hash.
- [ ] Chat attachments always go to the server configured for the app — never to a user-editable server list.
- [ ] The upload authorization is scoped to one server and one file, and reveals nothing about the file's name or contents.
- [ ] An oversized file is rejected before any bytes are sent.
## 📜 Notes
- Factor the duplicated kind-24242 auth-event builder out of `NostrUtilsMan.ts` / `NostrUtilsExt.ts` first; all three call sites then share one implementation.
- Two existing behaviours are wrong for this use and must not be copied: the auth event's `content` currently embeds the plaintext filename, and no `server` tag is set (BUD-11 warns a token without one is valid on any server that accepts it).
- Add `CHAT_BLOSSOM_URL` to `src/config/api.ts` using the existing `readEnv` / `trimTrailingSlash` helpers, plus `VITE_CHAT_BLOSSOM_URL` in `.env.example`. `getServers()` is deliberately left alone — it is user-editable and unsuitable for privileged documents.
- Fetch via `fetch` into a `blob:` URL, never `<img src>`: browsers don't attach custom headers to image requests. Revoke the object URL on unmount.
- Mint a `t=get` auth event on download — M5 requires it.
- Never use `PUT /media` (BUD-05): the server rewrites bytes, which destroys the AEAD.
- Build the mirror helper but leave it unused; mirroring privileged blobs to third-party servers is deliberately off (a `DELETE` never reaches a mirror).
## 📚 Resources
- Blossom BUD-02 (upload), BUD-06 (preflight), BUD-11 (auth): https://github.com/hzrd149/blossom
```

```md
# M3 — Carry attachments through the MLS chat transport
## 💡 Story
We need an attachment to travel with its message from sender to recipient and to still be there after a reload, so the chat behaves like any messaging app the user already knows.
## 🛠️ Acceptance Criteria
- [ ] A message can carry one or more attachments end to end, and they survive a page reload and a reconnect.
- [ ] A message with an attachment and no text works correctly, including the optimistic "sending" state resolving to the real message.
- [ ] An attachment added before the conversation handshake finishes is not lost.
- [ ] The WebSocket and NIP-17 transports still compile and behave unchanged.
## 📜 Notes
- Add `attachments?: ChatAttachment[]` to `ChatMessage` in `chatSocket.ts`. Additive, so the other transports are unaffected and `chatCache.ts` persists it with no change.
- `mlsChatSocket.ts`: widen `send`, replace the `pending: string[]` pre-handshake queue with a structured one, pass `imeta` tags into `createMessage`, and parse tags back in `toChatMessage`.
- Fix a latent bug while here: `useChat.ts` reconciles a pending send to its echo by comparing `body` strings. Attachment-only messages have an empty body and would all collide — match on body plus the first attachment's ciphertext hash.
- Upload happens in the UI layer before send, so a failed upload never produces a message pointing at a blob that isn't there.
## 📚 Resources
- webrtc/src/components/Utils/mlsChatSocket.ts, webrtc/src/hooks/useChat.ts
```

```md
# M4 — Add attachment compose and render UI to both chat surfaces
## 💡 Story
We need clients and lawyers to actually attach and open files, so a client can send a document to their lawyer without leaving the platform or falling back to email.
## 🛠️ Acceptance Criteria
- [ ] A user can attach a file from either chat surface and see its progress through encrypting → uploading → sent, with a retry on failure.
- [ ] Images preview inline; every other type shows a filename, size and download action.
- [ ] A file that is too large or of an unsupported type is refused with a clear message before anything is uploaded.
- [ ] An attachment whose file is no longer retrievable shows an explicit failed state rather than a broken image.
## 📜 Notes
- Build two reusable components (`AttachmentPicker`, `AttachmentBubble`) rather than inlining. The repo has 11 hand-rolled `<input type="file">` sites and no shared picker; this is the first one worth extracting.
- Mount in `Admin/Messages/LawyerMessages.tsx` (compose box ~`:534`, bubble ~`:462`) and the client chat drawer in `Client/Calendar/calendar.tsx` (~`:1334`).
- Allowed types: jpeg, png, pdf, txt, mp4, docx, xlsx, xls, pptx, odt. Caps: 25 MB, or 50 MB for mp4.
- For Office/OpenDocument files the authenticated MIME type is deliberately opaque, so pick the icon from the filename extension — it is covered by the AEAD, so it can be trusted.
- Show the thumbhash placeholder while an image decrypts.
## 📚 Resources
- Existing image helpers: webrtc/src/components/Utils/imageUtils.ts
```

```md
# M5 — Implement Blossom blob endpoints in the Actix backend
## 💡 Story
We need our own server to be the gatekeeper for stored files, so only our users can upload and only the two people in a conversation can retrieve what was shared in it. This is what keeps client documents in our own storage under our own retention rules.
## 🛠️ Acceptance Criteria
- [ ] Upload, preflight and download endpoints exist and store blobs in the configured bucket, keyed by content hash, returning byte-identical content on retrieval.
- [ ] Upload is rejected unless the request carries a valid, unexpired Nostr authorization signed by a known MoreInLaw - Online user and matching the bytes actually sent.
- [ ] Download is rejected unless the requester is the uploader or that uploader's peer in the conversation the file belongs to.
- [ ] The bucket is not publicly readable, downloads are served through the backend rather than redirected to storage, and no endpoint allows listing or enumerating blobs.
- [ ] Oversized uploads are refused before the body is read, and uploads are rate-limited per user.
## 📜 Notes
- No new dependencies, and the storage layer already exists — `src-rust/src/components/services/storage.rs` (merged from `main`) already provides `build_client()` with GCS-interop config (custom endpoint + path-style + HMAC creds), `media_bucket()`, `document_bucket()` and `public_url()`. Reuse it; do not add a parallel `BlobStore` abstraction. `webrtc/.env` already has live GCS credentials and a bucket provisioned for this feature: `STORAGE_MESSAGING_BUCKET=autovisiondrafter-messaging-001`.
- Add a `messaging_bucket()` accessor for that var (mirroring the existing `media`/`documents` fields and accessors), then propagate the new var to `.env.example`, `docker-compose.yaml`, and CLAUDE.md's backend-env list — the first two already enumerate the other `STORAGE_*` vars, so an omission here is silent.
- ⚠️ Fix a latent env-parsing bug in `storage.rs` while here — this ticket is what makes it bite. `docker-compose.yaml` passes every var as `${STORAGE_…:-}`, which sets an **empty string**, not an unset var. `std::env::var` returns `Ok("")` for that, so `unwrap_or_else` never fires and `if let Ok(endpoint)` succeeds: in CI, `media_bucket()` becomes `""` rather than `"autodrafter"`. Dormant today only because no Postman collection exercises the upload endpoints — this ticket adds one that will. Guard every read with `.ok().filter(|s| !s.is_empty())`, applied to the existing accessors too, not just the new one.
- CI needs a storage target: there is no MinIO service in `docker-compose.yaml` and `.env.test` has no `STORAGE_*` at all. Add a local-filesystem branch used when no endpoint is configured, so `blossom.json` can round-trip a blob in CI without network or secrets.
- Reuse `authentication::global_auth::verify_signature` (`global_auth.rs:227`) — it is kind-agnostic NIP-01 verification, so it validates a kind-24242 event as-is. Layer the BUD-11 checks on top (kind, `created_at`, `expiration`, `t` verb, `x` hash, `server` tag).
- Sensitive documents already must not use the user-facing Blossom/S3 toggle in `Servers.tsx` (CLAUDE.md, house policy). Chat attachments follow that existing rule — the messaging bucket is config-fixed, never user-selected.
- The conversation-scoped download check is a deliberate deviation from BUD-01, which mandates open reads and permissive CORS. Document it in-code so nobody "fixes" it back — it also means third-party Blossom clients cannot read our blobs, which is intended.
- Do not accept BUD-11's server-wide read grant; require a per-blob `x` tag.
- Stream the body; `JsonConfig` does not govern a raw `PUT`, so set a per-route `PayloadConfig` and hash while streaming. The server sees ciphertext, so its cap is the plaintext cap plus the 16-byte AEAD tag.
- Blossom expects bare status codes plus an optional `X-Reason` header, which conflicts with the repo's mandated `{error, code, details}` JSON. Emit both and comment why.
- `blobs` table must be mirrored into `webrtc/db/dump.sql` as well as a migration — CI loads only `dump.sql`. Check the allocation table in `webrtc/docs/Change-Code-docs.md` before claiming a migration number.
- Postman's sandbox can't do Schnorr signing, so pre-compute fixture auth events and cover the negative cases (expired, wrong verb, wrong hash, unknown pubkey, wrong conversation) in Rust unit tests.
- Retention is decided: 6-month **unlocked** policy on the messaging bucket, CMEK, 7-day soft delete. While a retention policy is in force GCS refuses to delete or replace an object, so a Blossom `DELETE` fails and **message deletion means blocking, not destruction**. Do not implement a blob-delete cascade, and do not lock the policy (a locked policy can only be extended).
- **Make blocking real, not cosmetic:** on message delete, tombstone the `blobs` row so the conversation-scoped `GET` refuses it. Otherwise "deleted" means "still fetchable by anyone holding the hash who is still in the conversation."
- **Log disposal as evidence** — ISO/IEC 27002:2022 A.8.10 expects deletion events to be recorded. Write an `audit_logs` entry on tombstone and on lifecycle expiry (timestamp, object hash, actor). Adding a new audit category requires updating the `CHECK` constraint in **both** the migration and `dump.sql`, or the write is silently dropped.
- Bucket name is `autovisiondrafter-messaging-001` per `.env` (authoritative), not the diagram's `autodrafter-messaging`.
## 📚 Resources
- .github/instructions/error-handling.instructions.md, webrtc/postman/README.md
- GCS S3 interoperability: https://docs.cloud.google.com/storage/docs/interoperability
```

```md
# M6 — Add attachment support to MoreInLaw - Offline mobile
## 💡 Story
We need the mobile app to send and open the same attachments as the web app, so a client on their phone and a lawyer at a desk are in one conversation with one set of files.
## 🛠️ Acceptance Criteria
- [ ] A file attached on mobile is uploaded encrypted and opens correctly on the web app.
- [ ] An attachment sent from the web app opens correctly on mobile.
- [ ] Attachments persist across app restarts.
- [ ] The same type and size rules as the web app are enforced, with the same messages.
## 📜 Notes
- No new infrastructure: the Blossom endpoints live on the backend VD already authenticates against, so reuse `auth::http::base_url()` and `auth::http::client()` (already configured to accept the dev mkcert certificate).
- Native Rust makes this easier than the web path — `mdk-core` is called directly with no wasm bridge. Add `features = ["mip04"]` to the existing `mdk-core = "=0.8.0"`.
- New `src-tauri/src/mls_chat/media.rs` (`session.engine().media_manager(...)`) and `src-tauri/src/blossom.rs`. For signing, follow `auth/crypto.rs::build_signed_login`, which already Schnorr-signs an arbitrary-kind NIP-01 event.
- `mls_chat/send.rs::send_message` builds its kind-9 rumor with no tags, exactly like the web path did — add `imeta` tags there, and surface `tags` on `MessageDto` in `types.rs`.
- Keep the `mdk-core` pin identical to the web app and bump both together. Drift fails closed (the attachment won't render) rather than corrupting data, but the feature still breaks.
- Storage is a bonus here, not a gap: `mdk-sqlite-storage` with the SQLCipher key from `mls_chat/key.rs::derive_db_key` keeps the media keys encrypted at rest — better than the web's plaintext IndexedDB snapshot.
- Add `tauri://localhost` to the backend's CORS allowed origins for the new routes.
## 📚 Resources
- ../historical_docs/AUTO_DRAFTER_API.md, ../historical_docs/AUTO_DRAFTER_AUTH.md
- VD repo: mil-offline/src-tauri/src/mls_chat/, .../auth/
```

```md
# M7 — Verify cross-platform interop and complete a security review
## 💡 Story
Before any real client document goes through this, we need evidence that attachments work in every direction between our two apps and that the protections we claim actually hold.
## 🛠️ Acceptance Criteria
- [ ] Attachments verified in all four directions: web→web, web→mobile, mobile→web, mobile→mobile, each surviving a reload or app restart.
- [ ] Negative tests pass: unauthenticated download refused; download by a third party who is not in the conversation refused; oversized upload refused; a file renamed to `.docx` whose bytes are not a document refused.
- [ ] Confirmed by inspection that the uploaded body is ciphertext, that no filename appears in the upload authorization, and that the storage bucket is not publicly readable.
- [ ] The review records which of the house storage design's Problem-B mitigations (uniform bucket-level access, Cloud Audit Logs, CMEK, narrow superadmin IAM) were actually applied to the messaging bucket, rather than assumed.
- [ ] A written security review is signed off before the feature is enabled for any real client.
## 📜 Notes
- Add a `verify:mls-media` script alongside the existing `verify:mls-relay` family — two engines, real relays, real server, assert byte-identical plaintext. Live-network, so not part of `npm test`.
- The reload test is the one most likely to regress: this codebase has already shipped and fixed a history-disappears-on-reload bug (`webrtc/docs/chat/persistence-explained.txt`).
- Known gap to state explicitly in the review, not to fix here: MLS has no multi-device support, so one account signed into both apps at once will break chat generally. Needs its own spike against Marmot's `features/multi-device.md`.
- Also record in the review: blob existence, size and upload time remain visible to our own server (an audit log we now own and must protect), and mirroring is deliberately disabled.
- State explicitly that chat attachments are immune to the house storage design's "Problem B" (broad superadmin `storage.objects.get` making private documents readable) because the stored bytes are ciphertext the server holds no key for — unlike every other path on that storage map (pro-bono proof, screening evidence, payment proof, lawyer ID/affidavit). It is the strongest argument for this design, and it generalises to those other paths if they ever adopt E2E encryption.
- Record the retention/deletion posture and its basis: deletion is *blocking* (DPA IRR §34), retention is a 6-month unlocked policy, disposal is logged (ISO/IEC 27002:2022 A.8.10), and a written disposition authority exists (ISO 15489 / A.5.33). Note the compliance-readability question is already settled by house design — `README.md` documents the in-session chat as *"server-readable… for compliance/audit, not E2E"*, and firm-reviewable documents have their own presign path — so E2E here is deliberate, not an oversight to "fix".
- **Do not over-claim in the write-up:** frame cryptographic erasure (if adopted) as a *destruction method* per NIST SP 800-88 / ISO 27040 / A.8.10 over ciphertext that never existed in plaintext, **not** as satisfying DPA §34 / GDPR Art. 17 erasure — no regulator has held that, and the EDPB declined to confirm it when asked directly. Verify NPC Circular 2023-06's "encryption as electronic disposal" clause against the signed PDF before citing it. ISO control text is copyrighted, so quote from a purchased copy in any audit-facing document rather than from summaries.
## 📚 Resources
- ../chat/mls-chat-architecture.md §3 (known gaps)
- webrtc/docs/storage/mil-online-storage-architecture.md (house storage design; Problem B)
- Marmot multi-device: https://github.com/marmot-protocol/marmot/blob/master/features/multi-device.md
```

```md
# M8 — Let users nominate their own Blossom server
## 💡 Story
Some users (or firms) want their chat attachments to also land on a Blossom server they run or trust themselves, instead of only our own storage, while still getting a working copy from us if their server ever goes away. This builds on M2/M5's core upload/fetch path rather than replacing it.
## 🛠️ Acceptance Criteria
- [ ] A user can nominate a Blossom server for their own account; a server that fails add-time verification (e.g. no working `/upload` route) is rejected with the real reason surfaced.
- [ ] Sending an attachment still produces a working copy in our own storage even when a nominated server is configured — recipients are never dependent on the nominated server being reachable.
- [ ] Our backend mirrors uploads to a nominated server only as the puller, never accepts a user-supplied URL as a redirect/proxy target — mirror fetches at a loopback or private-range address (direct or via redirect) are refused.
- [ ] A nominated server going offline mid-conversation does not prevent the recipient from retrieving the file — `AttachmentBubble` always fetches from our own `CHAT_BLOSSOM_URL`, never the nominated server directly.
- [ ] A user can remove or reorder their nominated server(s) via the existing server-list UI.
## 📜 Notes
- Frontend: `Servers.tsx` gains the nomination UI (add/remove/reorder), reusing the existing server-list UX rather than a bespoke one-off widget.
- Backend: `api/blossom.rs` gains `mirror_blob` plus `assert_safe_mirror_target`, an SSRF guard — direct loopback/private-range targets are refused, and the outbound `reqwest::Client` is built with `redirect::Policy::none()` so a redirect response is never followed rather than inspected-and-rejected after the fact.
- `uploadAttachmentBlob`'s predicted-URL + background-mirror architecture means the send path doesn't block on the mirror succeeding; `mirrorWithRetry` is session-lifetime only today (a reload before it exhausts its attempts drops the retry) and add-time verification is a one-time check, not periodic re-verification — both are known gaps carried forward into M7's review, not fixed here.
- See `chat-attachments-blossom-server-choice.md` for the design rationale behind letting users nominate their own server while keeping our own mirror as the durable copy.
## 📚 Resources
- chat-attachments-blossom-server-choice.md
- webrtc/src/components/ProfileSettings/components/Servers.tsx, webrtc/src-rust/src/components/api/blossom.rs
```

---

## Downstream / open items

- **Retention: answered** — 6-month unlocked policy on the messaging bucket, so deletion means
  *blocking*, not destruction (DPA IRR §34's own term). Still owed: a written **disposition
  authority** (ISO 15489 / 27002 A.5.33), disposal logging (A.8.10), and a real tombstone so
  blocking isn't cosmetic. See the Ground rules for the full position.
- **Still open — decide before M1:** whether to move to **per-attachment content keys** so
  cryptographic erasure works per-file rather than per-epoch. It deviates from mdk's `imeta`
  format, so it is a joint call with the VD team. Without it we fail OWASP Privacy Risk P6's
  "or upon request" limb.
- MLS multi-device support is a pre-existing gap in the whole chat (`../chat/mls-chat-architecture.md`
  §3), not something this epic fixes, but M7's four-direction interop testing is exactly the
  scenario that would surface it if a real account were ever signed into both apps at once.
  Recommend a separate spike ticket before that happens in practice.
- Video (MP4) chunking beyond the 50 MB tier is out of scope; if it turns out to matter, it
  needs application-level chunking (split into N blobs, manifest across multiple `imeta` tags)
  as its own ticket — Blossom has no chunked/resumable upload to build on.
- Sub-ticket numbers (M1–M7) get GitHub `AD-101`-prefixed issue numbers at issue-creation time.


---
```mermaid
flowchart TB
    subgraph Clients["Clients"]
        WebApp["Web App (Browser)<br/>mls-wasm via wasm-bindgen"]
        VDMobile["MoreInLaw - Offline (Tauri, mobile)<br/>native mdk-core, no wasm bridge"]
    end

    subgraph MLS["Client-side MLS/MIP-04 encryption (messaging only)"]
        direction TB
        MipEnc["ChaCha20-Poly1305, key = HKDF-SHA256(group exporter secret)<br/>independent of the group's own AES-128-GCM MLS ciphersuite"]
    end

    subgraph Backend["MoreInLaw - Online Rust Backend (src-rust, Actix)"]
        Presign["Presign endpoints<br/>get_upload_url / get_pro_bono_upload_url /<br/>get_identity_upload_url / sign_url"]
        PresignAuth["Auth per bucket:<br/>- media: unauthenticated, long-lived (public-designated content only)<br/>- document/identity: JWT + DB-row ownership check<br/>(resolve_document_access)"]
        BlossomEP["Blossom endpoints (AD-101, M5 — new)<br/>PUT /media/upload · GET /media/{sha256_ext} · HEAD /media/upload"]
        BlossomAuth["Auth: signed Nostr kind:24242 event (BUD-02/11)<br/>+ conversation-membership check (conversations table)<br/>— deviates from spec's open-read default, intentionally"]
        BlobStore["BlobStore trait → aws-sdk-s3 pointed at storage.googleapis.com<br/>(backend streams bytes itself — never presigns this bucket)"]
    end

    subgraph GCS["Google Cloud Storage — asia-southeast1, Autoclass, Uniform access, no allUsers anywhere"]
        Media["autodrafter-media<br/>Google-managed key · no retention lock · 7d soft delete"]
        Document["autodrafter-document<br/>CMEK: document-bucket-key · 6mo unlocked retention · 7d soft delete"]
        Identity["autodrafter-identity<br/>CMEK: identity-bucket-key · 6mo unlocked retention · 7d soft delete"]
        Messaging["autodrafter-messaging<br/>CMEK: messaging-bucket-key · 6mo unlocked retention · 7d soft delete<br/>content-addressed (sha256 keys, opaque MIP-04 ciphertext)"]
    end

    subgraph KMS["Cloud KMS — autodrafter-keyring (asia-southeast1, Software, Symmetric ENCRYPT_DECRYPT)"]
        K1["document-bucket-key"]
        K2["identity-bucket-key"]
        K3["messaging-bucket-key"]
    end

    SA["IAM: autodrafter-storage-prod service account<br/>Storage Object Admin on all 4 buckets — the ONLY principal with any bucket access<br/>(org's Domain Restricted Sharing policy blocks allUsers entirely)"]

    WebApp -- "profile/banner, pro-bono, ID uploads" --> Presign
    VDMobile -. "same presign flow" .-> Presign
    Presign --> PresignAuth
    PresignAuth -- "mints short-lived presigned PUT/GET" --> WebApp
    WebApp -- "direct PUT/GET via presigned URL" --> Media
    WebApp -- "direct PUT/GET via presigned URL" --> Document
    WebApp -- "direct PUT/GET via presigned URL" --> Identity

    WebApp --> MipEnc
    VDMobile --> MipEnc
    MipEnc -- "ciphertext + kind:24242 auth event" --> BlossomEP
    BlossomEP --> BlossomAuth
    BlossomAuth -- "verified" --> BlobStore
    BlobStore -- "stream ciphertext bytes" --> Messaging

    SA -.-> Media
    SA -.-> Document
    SA -.-> Identity
    SA -.-> Messaging

    K1 -.->|CMEK| Document
    K2 -.->|CMEK| Identity
    K3 -.->|CMEK| Messaging
```

### Notes against the diagram

Kept as supplied by the architecture owner; three corrections apply when implementing rather than
editing their boxes:

1. **Messaging bucket name** — the diagram says `autodrafter-messaging`; the live value in
   `webrtc/.env` is **`autovisiondrafter-messaging-001`**, which is authoritative. Use that.
2. **Identity bucket name** — the diagram says `autodrafter-identity` (correct spelling); `.env`
   has `STORAGE_IDENTITY_BUCKET=autodrafter-idenity` (misspelled). A real mismatch, outside AD-101
   scope, worth its own one-line issue. Nothing reads that var yet, and
   `get_identity_upload_url` does not exist — the identity path is designed but unbuilt.
3. **"BlobStore trait"** is conceptual. `src-rust/src/components/services/storage.rs` already does
   exactly what that box describes (aws-sdk-s3 against `storage.googleapis.com`, path-style, HMAC
   creds); M5 extends it with a `messaging_bucket()` accessor rather than adding a new trait.

`resolve_document_access` (`api/aws.rs:165`) does exist — the presign-auth box describes today's
code accurately.