# Personal Data Breach Response

Under the Data Privacy Act of 2012 (RA 10173) and NPC Circular 16-03, a
notifiable breach must be reported to the **National Privacy Commission and to
the affected data subjects within 72 hours** of becoming aware of it.

Seventy-two hours is not long. The point of this document is that nobody spends
the first six of them deciding who is in charge or working out which log to read.

---

## Is it notifiable?

Notify when **all three** hold:

1. **Sensitive personal information, or information that could enable identity
   fraud, is involved.** On this platform that is the normal case, not the
   exception: a legal aid application reveals that a named person sought legal
   help and why, plus household and financial circumstances. Certificates of
   indigency, affidavits and identification documents all qualify.
2. **There is reason to believe it was acquired by an unauthorised person.**
3. **It is likely to give rise to a real risk of serious harm.**

> **If you are unsure, notify.** The Act penalises concealment, not caution. A
> 72-hour clock you have already missed cannot be restarted.

Availability counts. A ransomware event or a destroyed database with no
restorable backup is a breach even if nobody read a single row.

### Things that are *not* a breach

Recorded so the clock isn't started unnecessarily:

- Failed login attempts against an account that was never accessed. These appear
  as `auth.login_failed` in `audit_logs` and are ordinary.
- A lawyer's public profile appearing on a Nostr relay. That is the designed
  behaviour, published under the lawyer's own key — see
  [data-subject-requests.md](./data-subject-requests.md).
- Chat ciphertext passing through a relay. Nobody holding it can read it.
- A participant recording a call they were lawfully in. Other participants were
  notified and could leave.

---

## Hour 0 to 1 — contain

**Name an incident lead before anything else.** One person decides; everyone else
reports to them. Breaches go badly when three people half-act in parallel.

Then, in order:

1. **Stop the bleeding.** If it is an exposed credential, rotate it (below). If
   it is a live intrusion, take the service down — availability costs less than
   continued exfiltration.
2. **Preserve evidence before you repair anything.** Snapshot the VM, copy the
   container logs out, and keep the `audit_logs` rows. Repairing first destroys
   the record of what happened, and you will be asked.
3. **Start a written timeline.** When you learned, from whom, what you did, what
   time. This becomes the NPC submission; reconstructing it from memory on day
   three does not work.

### Credential rotation

Every secret lives in `.env.deploy` on the VM. Rotating one means editing that
file and restarting the affected service.

| Secret | Effect of rotating | Consequence |
|---|---|---|
| `JWT_SECRET` | **Signs every session.** Rotate first if any token may be compromised. | Signs everyone out immediately. The Yjs and PeerJS servers read it too — restart all three or video and documents break. |
| `DATABASE_URL` password | Cuts off direct DB access | Restart the backend |
| `CHAT_ENCRYPTION_KEY` | Only used by the opt-in `websocket` chat transport | **Do not rotate casually** — it decrypts stored messages; a rotation without re-encryption makes them unreadable forever |
| `HOST_OPERATOR_NSEC` | The badge signing key | Previously issued badges stay signed by the old key and cannot be revoked from relays |
| `AWS_*` / `STORAGE_*` | Object storage access | Rotate at the provider as well |
| `HOST_GITHUB_TOKEN` | Ticket outbox only | Low urgency |

Rotating `JWT_SECRET` is the single most effective containment step for any
session or token compromise, and it is cheap: everyone logs in again.

---

## Hour 1 to 24 — establish scope

You cannot notify accurately without knowing who is affected. Sources, in order
of usefulness:

**`audit_logs`** — the first place to look. Covers `auth.login_failed`,
`account_admin.invite_created` / `invite_redeemed`,
`account_admin.tab_permissions_updated`, `badge.issued`, and the ticket outbox.

```sql
SELECT * FROM audit_logs
 WHERE created_at > now() - interval '30 days'
 ORDER BY created_at DESC;
```

**Note the limits before relying on it.** Audit logging is fire-and-forget: a
write that fails is swallowed and appears only as an `[AUDIT] failed to write`
line in the server log. The `category` column also has a `CHECK` constraint that
has been broken three times, silently dropping events. **Absence of a log entry
is not evidence the thing did not happen.**

**Container logs** — `docker compose logs backend`, and the `yjs` / `peerjs`
services for socket-level denials, which now name their cause.

**Database state** — `users.last_login_at`, `refresh_tokens` rows, and the
submission tables for what a compromised account could have read.

**What you will not be able to determine:** whether message contents were read.
They are end-to-end encrypted, so the servers never held them. State this
plainly; it is favourable and it is true.

---

## Within 72 hours — notify

### The National Privacy Commission

Submit via the NPC's breach notification channel (privacy.gov.ph). Include:

- Nature of the breach, and the window it covers
- Categories and approximate number of data subjects and records
- Likely consequences
- Measures taken and proposed
- Contact details of your Data Protection Officer

**If you do not yet have full scope, notify anyway and say so.** A notification
marked incomplete, with a commitment to follow up, beats a late one.

### The affected data subjects

In plain language, and directly where you can reach them. Say what happened, what
information was involved, what you have done, and what they should do — change
keys, watch for fraud.

A note specific to this platform: an affected person's identity is a Nostr
keypair. **If private keys may be compromised, tell them to generate a new
keypair**, since a key cannot be "reset" the way a password can. The old identity
stays compromised permanently.

---

## After

- **Record it.** The Act requires a register of all breaches, including those you
  decided were not notifiable, with your reasoning.
- **Fix the cause**, and write down what changed.
- **Re-read [data-retention.md](./data-retention.md).** If the breach exposed data
  you should already have deleted, that is a second, separate finding — and
  remember a pre-deploy `pg_dump` is taken before every deploy, so check whether
  backups extended the exposure.

---

## Fill these in before you need them

**PLACEHOLDER — the Host must complete this section.** An incident is the wrong
time to find out nobody knows the DPO's mobile number.

- Incident lead, and deputy
- Data Protection Officer: name, email, mobile
- Who may authorise taking the service offline
- Where `.env.deploy` secrets are held, and who can reach them
- Hosting and storage provider support contacts
- Legal counsel
