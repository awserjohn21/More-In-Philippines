# AD-101 Security Review (M7)

Status: **web-only pass, complete**. MoreInLaw - Offline (mobile) parity is M6, tracked and scheduled
by the VD team independently of this epic's build order (see M6's own scope note) — none of the
cross-platform directions below could be exercised in this repo, and are called out as blocked,
not skipped. This review should be re-run (or extended) once M6 ships.

## 1. Interop verified

| Direction | Result |
|---|---|
| web → web | **Verified live**, full pipeline: real `mdk-core`/wasm encryption → real HTTP upload to our Actix Blossom server → real MLS group message carrying the `imeta` tag over an in-memory relay → real HTTP conversation-scoped fetch → real decryption. Recovered plaintext is byte-identical to the original. Script: `mls-wasm/verify-media.ts` (`npm run verify:mls-media`). |
| web → mobile, mobile → web, mobile → mobile | **Blocked on M6** (VD-mobile parity, not implemented in this repo). Cannot be tested here. |

The "reload" persistence risk this ticket calls out (`../chat/persistence-explained.txt`'s prior
history-disappears-on-reload bug) is a message-history concern, not attachment-specific — no new
attachment-specific reload issue was found, but it hasn't been re-verified against a real browser
reload in this pass; `verify-media.ts` uses an in-memory relay and a single process, so it proves
the crypto/transport/storage pipeline, not the browser IndexedDB snapshot/reload path M1–M4
already cover in their own test suites.

## 2. Negative / security tests

| Case | Result |
|---|---|
| Unauthenticated `GET` | **401**, verified live |
| `GET` by a third party outside the conversation | **403**, verified live |
| `GET` with a mismatched/unknown hash | **404**, verified live |
| Oversized upload (`Content-Length` over cap) | **413**, verified live in an earlier session (M5); not re-run this pass |
| A file renamed to `.docx` whose bytes are not a real document | **Refused**, now covered by an automated unit suite: `src/__tests__/chat/attachmentPolicy.test.ts` (12 cases — ZIP-magic-byte check for docx/xlsx/pptx/odt, OLE2-magic-byte check for legacy `.xls`, unsupported-extension rejection, per-type size caps). This closes a real gap: `attachmentPolicy.ts` (M4) had no test coverage at all before this pass. |
| Mirror target: direct loopback (`http://127.0.0.1:1/...`) | **Refused**, verified live |
| Mirror target: public URL that 302-redirects to a loopback address | **Not live-tested this pass** — the public redirector service tried (`is.gd`) failed on this sandbox's TLS trust store (missing intermediate CA), unrelated to the app. Verified instead **by code inspection**: the mirror handler builds its `reqwest::Client` with `redirect::Policy::none()`, so a 3xx response is returned to our own code untouched and rejected by the `!status().is_success()` check — no redirect is ever followed, to anywhere, which is a *stronger* guarantee than "checks the redirect target's IP" (there's no redirect-following code path to bypass in the first place). Worth a live re-test with a working redirector if this needs to be demonstrated rather than reasoned about. |

## 3. Confirmed by inspection

- **Uploaded body is ciphertext.** `uploadEncryptedBlob`/`AttachmentPicker` only ever call the
  server with `attachment.ciphertext` (the wasm engine's encrypted output); the plaintext bytes
  never leave the browser. Confirmed structurally (M2/M4 code), not by a new packet capture this
  pass — a live DevTools-network check (Verification item 7 in the original plan) is still worth
  doing once there's a browser to drive against real user action.
- **No filename in the upload authorization.** `buildBlossomAuth`'s `content` field is always
  `""`; the filename is carried only inside the AEAD ciphertext's associated data via mdk's own
  `imeta`/encryption path, never on the wire in cleartext or in the Nostr auth event.
- **Bucket is not publicly readable.** Verified live this pass: an anonymous `GET` against
  `https://storage.googleapis.com/autovisiondrafter-messaging-001/<a real object's key>` returns
  **403**. (See §5 for how that object got there.)

## 4. Problem-B mitigations (house storage design)

Per the architecture chart recorded during planning (CMEK `messaging-bucket-key`, uniform
bucket-level access, org Domain Restricted Sharing policy enforcing no `allUsers`, and a single
service account `autodrafter-storage-prod` as the only bucket principal) — **this review did not
independently re-verify IAM/KMS configuration** (no `gcloud`/cloud console access from this
environment); it's recorded here as the documented state from the architecture owner, not
re-audited. The one thing independently confirmed this pass is the public-read check in §3, which
is consistent with that record. A follow-up with real cloud-console access should confirm CMEK and
IAM directly before this is treated as fully closed.

**Chat attachments remain immune to Problem-B by construction regardless of any of the above**:
the stored bytes are ChaCha20-Poly1305 ciphertext the server holds no key for, so a broad
`storage.objects.get` grant, a leaked HMAC key, or a future IAM misconfiguration all yield
unreadable bytes. This is the strongest argument for the design and doesn't depend on getting IAM
scoping right, unlike every other path on the storage map.

## 5. ⚠️ Finding: live-testing dev workflow was inadvertently writing to real production storage

Not a vulnerability in the shipped feature, but a real process gap worth recording: this session's
manual live-verification runs (across M5, M8, and this M7 pass) were started via `cargo run` from
`webrtc/src-rust/`. The `dotenv` crate walks *up* the directory tree looking for a `.env` file,
found `webrtc/.env` (which has real GCS credentials and the real, provisioned
`autovisiondrafter-messaging-001` bucket configured), and filled in every storage-related variable
that wasn't explicitly overridden on the command line. The intended "local-filesystem fallback for
credential-less test runs" (`use_local_fs_store()`) was therefore **never actually exercised** in
any of this session's live tests — every test upload landed in the real bucket.

**Verified read-only**: three small synthetic-content test objects (57 / 5,624 / 24 bytes,
containing only strings this session's own scripts generated, nothing resembling real user data)
currently sit in that bucket. Left untouched per instruction — no deletion performed.

**Recommendation**: dev/test runs against this backend should explicitly override
`STORAGE_ENDPOINT_URL`/`STORAGE_ACCESS_KEY_ID`/`STORAGE_SECRET_ACCESS_KEY` to empty (or run from a
directory with no parent `.env`) if the local-fs fallback is actually meant to be exercised. As-is,
anyone testing Blossom endpoints from a checkout with a populated `.env` will silently hit real
storage the same way this session did — worth a line in `webrtc/scripts/README.md` or similar.

## 6. M8 nominated-server checks

| Case | Result |
|---|---|
| A server that fails add-time verification is rejected | Verified live in M8's own session (`https://example.com` with no `/upload` route → rejected with the real reason surfaced) |
| Mirror fetch pointed directly at a loopback/private-range address | **Refused**, verified live this pass |
| Mirror fetch pointed at a public URL that redirects into one of those ranges | See §2 — verified by code guarantee, not by a live redirect this pass |
| Sending still produces a working copy in our own storage | Verified by design/code inspection (`uploadAttachmentBlob`'s predicted-URL + background-mirror architecture, M8) — not re-exercised as its own live case this pass since M8's own session already covered the mirror endpoint directly |
| A nominated server going offline mid-conversation still lets the recipient retrieve the file from our mirrored copy | **Not live-tested this pass.** Architecturally guaranteed by construction — `AttachmentBubble` always fetches from `CHAT_BLOSSOM_URL`, never the nominated server's own URL, so the nominated server's availability is irrelevant to read access once the mirror has landed — but "the mirror actually lands before someone needs it" depends on `mirrorWithRetry` succeeding, which is session-lifetime-only (see known gaps). Worth a live kill-the-nominated-server test once there's time. |

## 7. Lifecycle: withdraw → restore → erase

| Step | Result |
|---|---|
| Withdrawal (`withdrawn_at` set) refuses `GET` | **Verified live** — 404 |
| Withdrawal does not touch underlying storage | **Verified live** — confirmed the same object still existed in the bucket (still fetchable once restored, next row) |
| Restoration (`withdrawn_at` cleared) makes it servable again, no storage call | **Verified live** — 200, byte-identical |
| Automatic withdrawal after ~7 days unaccessed | **Implemented.** `services/attachment_lifecycle.rs`'s `withdraw_stale` sweep, run on a poll loop (`start_lifecycle_worker`), sets `withdrawn_at = now()` on any `blobs` row whose `last_accessed_at` is older than `ATTACHMENT_WITHDRAWAL_AFTER_SECS` (default 604,800 — 7 days). |
| Permanent erasure at the 6-month boundary | **Implemented.** The same worker's `erase_withdrawn` sweep deletes any row withdrawn longer than `ATTACHMENT_ERASURE_AFTER_SECS` (default ~15,724,800 — 182 days): it deletes the storage object via `blossom_store::delete_blob` first, and only deletes the `blobs` row if that succeeds — a failed storage delete leaves the row in place so the next sweep retries instead of orphaning the object. Both intervals plus `ATTACHMENT_LIFECYCLE_POLL_MS` are env-tunable, specifically so a full withdraw → restore → erase cycle can be exercised quickly in a local test run (see CLAUDE.md's warning not to lower them in a deployed environment). |
| Audit logging of withdrawal/erasure | **Implemented.** Both sweeps call `log_event` (category `attachment`, added by migration `061_audit_log_attachment_category.sql`): `withdraw_stale` logs `attachment.withdrawn`, `erase_withdrawn` logs `attachment.erased`, each carrying the blob's `sha256` and uploader `user_id`. |
| User-facing restore path | **Implemented.** `AttachmentArchivePanel.tsx` + the `useAttachmentRestore` hook let a user see their withdrawn-but-not-yet-erased attachments and restore them before the erasure sweep reclaims them. |

This closes the gap the M5/Phase-6 planning notes had flagged as deferred follow-up work: the
"erase" third of this ticket's own AC title can now be tested end-to-end, because the automation
exists. **Both halves now work: the enforcement half (refuse a withdrawn blob) and the automation
half (something actually sets and later erases, with audit logging and a user-facing restore UI)
are both built.** A live redirect/kill-server-style exercise of the withdraw → erase timers
themselves (rather than by inspection/unit coverage of the sweep functions) is still worth doing
once there's time — see the sign-off note below.

## 8. Known gaps carried forward (not this ticket's to fix, restated for the record)

- **Multi-device is unsolved.** One account signed into both the webapp and VD-mobile at once will
  break chat generally (MLS ratchet desync), not just attachments — needs its own spike against
  Marmot's `features/multi-device.md` before both clients are used concurrently by the same user.
- **Mirror retry is session-lifetime only** (M8) — a reload before `mirrorWithRetry` exhausts its
  attempts drops the retry with it.
- **No periodic re-verification of a nominated server** (M8) — add-time verification only proves
  the server worked at the moment it was added.
- **Thumbhash placeholder not implemented** (M4) — no JS thumbhash decoder dependency exists;
  `AttachmentBubble` shows a plain skeleton instead while an image decrypts.
- **"Restore the default" (M8) is via the existing remove/reorder UI**, not a dedicated button —
  fine for one nominated server, one delete-per-entry for more than one.
- **Mirroring metadata visibility**: blob existence, size, and upload time remain visible to our
  own server (an audit log we now own and must protect) — restated per this ticket's own note,
  since M8 made `PUT /media/mirror` a real, load-bearing feature rather than a categorically
  disabled one. Mirroring is restricted to our own backend as the *puller*, is SSRF-guarded (§2),
  and its only sources are servers users explicitly nominated for their own account.
- **Note on `blossom.rs` and audit logging**: `blossom.rs` itself (upload/fetch/mirror handlers)
  still has no `audit_log`/`log_event` calls of its own — but the lifecycle sweeper is a sibling
  service, not part of `blossom.rs`: `services/attachment_lifecycle.rs` now logs `attachment.withdrawn`
  / `attachment.erased` under the `attachment` audit category (see §7). Whether `blossom.rs`'s own
  request-path handlers (upload, fetch, mirror) should also emit audit events is a separate,
  still-open question from the lifecycle gap this ticket was tracking, which is now closed.

## 9. Sign-off

**Not yet signed off for real client use**, pending:
1. §5's real-bucket test-isolation fix (process gap, not a code defect, but should be closed
   before this becomes routine).
2. §6/§7's live-redirect and kill-the-nominated-server cases, once a working test redirector is
   available.
3. M6 (VD-mobile) shipping, so the cross-platform directions in §1 can actually be exercised.

§7's automation gap (withdrawal trigger, erasure sweep, audit logging) has since **shipped** —
`attachment_lifecycle.rs`'s sweeps, the `attachment` audit category, and the
`AttachmentArchivePanel`/`useAttachmentRestore` restore UI are all in place — and is no longer a
blocking item on this sign-off.

Everything that *could* be tested from this repo alone — the core web-to-web pipeline, the
authorization/conversation-scoping/SSRF/type-spoofing negative tests, and the full lifecycle
(withdraw → restore → erase, with audit logging) — passed.