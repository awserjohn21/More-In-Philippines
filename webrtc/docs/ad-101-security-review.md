# AD-101 Security Review (M7)

Status: **web-only pass, complete**. MIL - Offline (mobile) parity is M6, tracked and scheduled
by the VD team independently of this epic's build order (see M6's own scope note) — none of the
cross-platform directions below could be exercised in this repo, and are called out as blocked,
not skipped. This review should be re-run (or extended) once M6 ships.

## 1. Interop verified

| Direction | Result |
|---|---|
| web → web | **Verified live**, full pipeline: real `mdk-core`/wasm encryption → real HTTP upload to our Actix Blossom server → real MLS group message carrying the `imeta` tag over an in-memory relay → real HTTP conversation-scoped fetch → real decryption. Recovered plaintext is byte-identical to the original. Script: `mls-wasm/verify-media.ts` (`npm run verify:mls-media`). |
| web → mobile, mobile → web, mobile → mobile | **Blocked on M6** (VD-mobile parity, not implemented in this repo). Cannot be tested here. |

The "reload" persistence risk this ticket calls out (`persistence-explained.txt`'s prior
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
| Automatic withdrawal after ~7 days unaccessed | **Not implemented.** No trigger, cron, or worker sets `withdrawn_at` anywhere in the codebase — the column and the `GET`-side check exist (M5); the withdrawal side does not. |
| Permanent erasure at the 6-month boundary | **Not implemented.** No GCS lifecycle rule and no sweeper worker exist. |
| Audit logging of withdrawal/erasure | **Not implemented.** `blossom.rs` has no `audit_log`/`log_event` calls at all; M5's own notes called for this (`audit_logs` category `badge`-style addition) and it was never done. |

This matches what the M5/Phase-6 planning notes already flagged as deferred follow-up work, not a
regression — but it means the "erase" third of this ticket's own AC title genuinely cannot be
tested, because the mechanism doesn't exist yet. Filing this explicitly rather than marking the AC
done: **the enforcement half (refuse a withdrawn blob) works; the automation half (something
actually sets and later erases) is unbuilt.**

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

## 9. Sign-off

**Not yet signed off for real client use**, pending:
1. §5's real-bucket test-isolation fix (process gap, not a code defect, but should be closed
   before this becomes routine).
2. §6/§7's live-redirect and kill-the-nominated-server cases, once a working test redirector is
   available.
3. §7's automation gap (withdrawal trigger, erasure sweep, audit logging) — a real follow-up
   ticket, not optional polish, since "6 months then erased" is a compliance-relevant claim this
   epic's own planning made to management.
4. M6 (VD-mobile) shipping, so the cross-platform directions in §1 can actually be exercised.

Everything that *could* be tested from this repo alone — the core web-to-web pipeline, the
authorization/conversation-scoping/SSRF/type-spoofing negative tests, and the lifecycle
enforcement half — passed.