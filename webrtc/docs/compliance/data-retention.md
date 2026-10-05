# Data Retention Schedule

Required of a personal information controller under the Data Privacy Act of 2012
(RA 10173), which obliges a controller to keep personal data only as long as the
purpose requires, and to dispose of it securely afterwards.

Two kinds of row appear below, and the difference matters:

- **Enforced in code** — a worker or a constraint actually deletes or anonymises
  the data. The file and setting are named, so the claim can be checked.
- **Policy only** — the Host is expected to do this, and *nothing in the software
  makes it happen*. These are the rows that quietly become false. Treat each as an
  open task until either the Host runs it as a documented procedure or someone
  writes the job.

A Host deploying this instance owns this document. The periods below are the
software's defaults and the authors' recommendations; where law, the Rules of
Court, or a professional obligation requires longer, the longer period governs
and this file should be edited to say so.

---

## Enforced in code

| Data | Retention | Where |
|---|---|---|
| Pro bono declarations (`form_data`) | Soft-deleted at the decision (approve or reject), **hard-deleted 7 days later** | `services/screening_retention.rs`, `SCREENING_FORM_RETENTION_SECS`, stamp in `screening_submissions.form_soft_deleted_at`. Until the hard delete the form is recoverable (clear the stamp) and the lawyer can download it, so the record stays with the professional obliged to keep it. Pre-deploy database dumps keep a deleted form until they rotate out. **The uploaded certificate and signed declaration are not yet covered**, see below |
| Lawyer verification evidence (affidavit, ID, selfie) | **Unreachable 7 days after the decision; physically deleted when the bucket's retention allows (about 187 days after submission)** | `services/affidavit_evidence_retention.rs`. Stage A clears the database keys and queues the object in `evidence_deletion_queue` (migration 087) in one transaction; stage B deletes it once `delete_after` passes. `AFFIDAVIT_EVIDENCE_GRACE_SECS` is how long reviewers can keep viewing it; `AFFIDAVIT_EVIDENCE_BUCKET_RETENTION_SECS` must stay above the bucket's retention policy. Soft delete on the bucket keeps a deleted object recoverable for its window |
| Consultation documents | Withdrawn at session end; erased on the bucket's schedule | `services/session_document_lifecycle.rs`, `SESSION_DOCUMENT_DELETE_GRACE_SECS` / `_RETENTION_SECS` |
| Chat attachments — unaccessed | Withdrawn from active storage after **7 days** without access | `services/attachment_lifecycle.rs`, `ATTACHMENT_WITHDRAWAL_AFTER_SECS` (604,800) |
| Chat attachments — withdrawn | Storage object **erased** ~**182 days** after withdrawal | same file, `ATTACHMENT_ERASURE_AFTER_SECS` (15,724,800) |
| Access tokens | **5 minutes** | JWT expiry |
| Refresh tokens | **30 days**, rotated on every use; the old one is invalidated immediately | `authentication/global_auth.rs` |
| Login challenges | Short-lived, swept on a TTL | challenge store |
| Account invites | **168 hours** (7 days) by default, or until revoked | `INVITE_TOKEN_TTL_HOURS` |
| In-process server log buffer | Bounded ring buffer, WARN and above, lost on restart | `services/log_ring_buffer.rs` |
| Client-side error buffer | In memory only, ~50 entries, lost on page close | `ErrorHandling/clientLogBuffer.ts` |

**Bucket facts (Cloud Console, 2026-10-05):** three of the four buckets, including the chat-attachment bucket, carry a **locked 6-month retention policy**, so no object in them can be deleted, by us or by anyone, until 6 months after upload, and the lock cannot be shortened. The fourth has none. All four have soft delete. **None has a lifecycle rule**, so nothing deletes objects automatically once the retention passes: files the app never explicitly deletes (the pro bono certificate and signed declaration, any orphaned object) stay indefinitely. *Which bucket is the unlocked one still needs confirming against the bucket names.*

The two decided-application sweeps (`screening_retention`, `affidavit_evidence_retention`)
are **off by default** because they destroy data irreversibly: a deployment must set
`SCREENING_RETENTION_ENABLED=true` / `AFFIDAVIT_EVIDENCE_RETENTION_ENABLED=true` for the
periods above to be enforced. Until then they are policy, not practice.

The three `ATTACHMENT_*` values are env-tunable so a full withdraw → restore →
erase cycle can be exercised in one sitting during testing. **Never lower them in
a deployed environment** — the defaults are the intended durations.

---

## Uploaded files — only two of seven are swept

Worth stating separately, because "we have a lifecycle worker" is easy to hear as
"files are managed".

| Upload | Swept? |
|---|---|
| Chat attachments | **Yes** — `attachment_lifecycle.rs` |
| Consultation documents | **Yes** — `session_document_lifecycle.rs` |
| Certificates of indigency | **File: no.** The form answers are swept (`screening_retention.rs`); the uploaded certificate and signed declaration are not |
| Lawyer affidavits | **Yes, opt-in** — `affidavit_evidence_retention.rs`, but not before the bucket's retention has elapsed |
| Lawyer ID cards | **Yes, opt-in** — same sweep and floor |
| Verification selfies | **Yes, opt-in** — same sweep and floor. `live_check_photo` (a `users` column) is **not** swept |
| Payment proof | **No** |
| Ticket screenshots | **No** |
| Profile images | **No** |

The unswept ones are kept indefinitely. Several are the most sensitive objects the
platform holds — identity documents and biometrics.

**Verification evidence is unlinked at 7 days but deleted later.** The identity bucket enforces
a retention policy, so the earliest the objects can actually be deleted is about 187 days after
submission. At 7 days after the decision the sweep clears the database keys, so nothing in the
app can read the files (the document endpoint only serves keys a table tracks), and queues the
object in `evidence_deletion_queue` with the earliest time the bucket accepts the delete. Until
then the objects exist, visible only to a bucket admin. A bucket lifecycle rule is still worth
adding as a backstop for anything that was never queued.

Two constraints anyone adding a sweep will hit:

- **`certificate_key` is `NOT NULL`**, so erasing a certificate needs either a
  nullable column or an `erased_at` marker that read paths filter on, in the way
  `session_documents` uses `deleted_at`.
- **The document bucket enforces its own retention window.** A delete before it
  expires is refused with `RetentionPolicyNotMet`, and a naive sweep then retries
  hourly for months while the bytes sit untouched. `attachment_lifecycle.rs`
  encodes the floor as `DEFAULT_MIN_TOTAL_LIFETIME_SECS` (187 days); a new sweep
  needs the same guard.

---

## Policy only — not enforced by any code

| Data | Recommended | Notes |
|---|---|---|
| Account records (`users`) | Life of the account, then **1 year** | Deactivation (`deactivated_at`) is reversible and is *not* deletion. Nothing purges deactivated accounts. |
| Legal aid applications and Certificates of Indigency | **5 years** after the matter closes | Sensitive personal information. The longest-consequence data here — set this deliberately, with the firm's retention counsel. |
| Lawyer verification (affidavits, professional ID, verification photo) | Life of the account, then **1 year** | Supports the decision to admit a lawyer; keep while that decision stands. |
| Session documents | Per the firm's client-file obligations, typically **years** | Documents are made unreachable when a session ends, which is *not* erasure — the rows remain. |
| Bookings and consultation records | **5 years** | Ordinary business records. |
| Audit logs | **1 year** minimum, **2 years** recommended | Needed to investigate misuse; itself personal data, so not indefinite. |
| Support tickets and attached diagnostics | **1 year** | May contain incidental personal data in log text. |
| Payment records | As tax and accounting rules require, typically **10 years** | Governed by revenue regulations, not by this document. |

---

## Data the Host cannot delete

Stating these plainly, because a retention schedule that implies otherwise is
misleading and will be relied on by someone answering a data-subject request.

- **Message contents.** Chat is end-to-end encrypted (`CHAT_TRANSPORT` and
  `ROOM_CHAT_TRANSPORT` both default to `mls`). The servers never hold readable
  text, so there is nothing to retain, produce or erase. Deletion happens on each
  participant's own device.
- **Lawyer profiles published to Nostr relays.** Public, worldwide, redistributed
  by third parties, and effectively permanent. Nostr has no reliable delete. A
  lawyer should be told this before publishing, not after asking for erasure.
- **Old MLS key packages and invites** on public relays, for the same reason.
- **Call recordings made by a participant.** Saved to that person's own device;
  the service never receives a copy and cannot reach it.

---

## Disposal

Erasure of a storage object is performed by the attachment lifecycle worker.
Database rows deleted under the policy rows above are removed by the Host.

**Database backups already rotate.** `scripts/deploy-roll.sh` takes a `pg_dump`
into `backups/` on the VM before each deploy and keeps **the last 7**, deleting
older ones:

```sh
ls -1t backups/*.dump | tail -n +8 | xargs -r rm --
```

Nobody has to run this; it happens on every deploy. But note what it is: a
**count**, not a period. Seven deploys is seven months on a quiet instance and
under a day during an active week, so the window a deleted row survives in
backups swings with release cadence rather than with anything you decided.

For a defensible answer to "how long do you keep backups", add a time bound as
well as the count — delete dumps older than N days on the same line — and record
N here. 30 days is a reasonable default: long enough to recover from a fault
noticed after a holiday weekend, short enough that an erasure takes real effect
within a month.

These dumps contain the whole database in the clear. They need the same
protection as the live data: encrypted at rest, reachable only by whoever
administers the instance.

---

## Review

Review annually, and whenever a feature changes what is collected. The code
references above are the checkable part: if a named file or setting no longer
exists, this document is out of date and the row it supports is unverified.
