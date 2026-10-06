# Handling a Data Subject Request

Under the Data Privacy Act of 2012 (RA 10173) a data subject may ask to see what
you hold about them, correct it, have it erased or blocked, receive it in a
portable form, or object to how it is used. The Act gives you **15 working days**
to act, extendable once with written notice.

This is the Host's procedure. It names the tables and endpoints involved, so a
request can be fulfilled without reverse-engineering the schema under time
pressure.

> **Read this before promising anything.** Several rights cannot be fully
> delivered by this platform, for architectural reasons that are not going to
> change. Those limits are in [What you cannot do](#what-you-cannot-do) and
> should be stated to the requester **in your first reply**, not discovered at
> day 14.

---

## Before you start

**Verify who is asking.** Fulfilling a request from an impostor is itself a
breach, and here the stakes are unusually high: these records reveal that a named
person sought legal aid, and why.

Identity on this platform is a Nostr keypair, which gives a clean proof nobody
can fake: **ask the requester to sign a challenge phrase with the private key for
the `npub` in question.** That is the same proof they use to log in. Accept a
government ID as a fallback only where the account cannot be used — the account
holder has lost the key — and record which method you accepted and why.

**Log the request** the day it arrives: who, what they asked for, the date, and
the date 15 working days out.

---

## Right of access — "what do you hold about me?"

**No export exists.** Nothing in the application produces a copy of a person's
data; this is assembled by hand against the database.

Find the account first:

```sql
SELECT id, npub, is_lawyer, is_paralegal, is_super_admin, approval_status,
       created_at, last_login_at, deactivated_at
  FROM users WHERE npub = :npub;
```

Then collect from every table that references that `id` or `npub`. As of this
writing:

| Applies to | Tables |
|---|---|
| Everyone | `users`, `refresh_tokens`, `audit_logs` (`actor_user_id`), `support_tickets` (`reporter_user_id`), `conversations` (`user_a_id`/`user_b_id`), `account_badges` (`npub`) |
| Clients | `screening_submissions` (`client_id`), `lawyer_time_slots` (`client_id`), `invoices`, `btcpay_onchain_payments`, `refund_requests`, `pro_bono_monthly_usage` |
| Lawyers | `approval`, `affidavit_screening_submissions`, `lawyer_practice_areas`, `lawyer_time_slots` (`lawyer_id`), `pro_bono_codes`, `split_payment_sessions`, `tickets`, `lawyer_badges` |
| Paralegals and staff | `admin_persona_profiles` |

Do not hand over a raw dump. The Act requires the information in an
understandable form, and a dump will contain other people's data — a booking row
names both client and lawyer; a `conversations` row names both participants.
Redact the other party, and explain the fields in plain language.

**Also tell them what is stored outside the database**, or the answer is
incomplete: uploaded files in object storage (certificates, affidavits,
identification, payment proof), and — for lawyers — the public profile they
published to Nostr relays.

---

## Right to correction

Most profile data is editable by the person themselves in the application, and
lawyer profile data lives on Nostr under their own key — they correct it by
republishing, and the Host cannot do it for them.

For fields only staff can change (approval status, role flags, rejection
feedback), correct them through the application where a screen exists. Use SQL
only where none does, and record what you changed and why.

A decision is not an inaccuracy. If someone disputes a rejection rather than a
typo, that is an appeal, not a correction request — handle it as one and say so.

---

## Right to erasure or blocking

**Blocking (reversible) — prefer this.** Deactivation sets `deactivated_at`,
stops the account being used, and keeps the records:

```
POST /api/superadmin/accounts/{npub}/deactivate
```

Super Admin only. Reversible via `/reactivate`.

**Erasure (irreversible).**

```
DELETE /api/superadmin/accounts/{npub}
```

This **refuses** when the account has history that deleting would orphan — see
`services/account_lifecycle.rs`, which probes exactly those tables. That refusal
is a feature, not an obstacle: it is telling you that erasing this person would
damage records about other people, or records you are obliged to keep.

The right to erasure is **not absolute**. It does not apply where the data is
needed for a legal claim, or where another law requires retention — which covers
most of a legal aid file. When refusing, say which ground you rely on, in
writing. Offer blocking instead; it usually satisfies the concern.

---

## Right to data portability

Serve this with the same export as the right of access, in a structured format
(JSON or CSV rather than a PDF).

Note honestly that the most portable thing they own — their Nostr identity and
published profile — is already theirs, under their own key, and travels without
your involvement. That is the point of the architecture, and it is worth saying.

---

## What you cannot do

State these in the first reply. Discovering them at day 14 turns a routine
request into a complaint.

**Message contents.** Chat is end-to-end encrypted. The servers hold no readable
text, so there is nothing to produce, correct or erase — and nothing to hand over
if compelled. Direct the person to their own device.

**Anything published to Nostr relays.** A lawyer's public profile, and old MLS
key packages, are distributed worldwide to relays you do not operate. Nostr has
no reliable delete. This cannot be undone and should have been disclosed before
publication.

**Call recordings made by a participant.** Saved to that person's own device. The
service never receives a copy.

**Backups.** A deletion does not reach `pg_dump` files already taken — and one is
taken before every deploy (`scripts/deploy-roll.sh`). Either confirm your backup
retention period has since expired those files, or tell the requester the data
persists in backups until it does. See
[data-retention.md](./data-retention.md).

---

## Closing out

Reply in writing, within 15 working days, saying what you did and — where you
refused — which ground you relied on. Keep the correspondence.

If you cannot meet the deadline, write **before** it passes, with a reason and a
new date. The Act allows one extension; silence is a breach in itself.

Tell the person they may complain to the National Privacy Commission
(privacy.gov.ph) if unsatisfied. Saying so is not an invitation; it is required,
and omitting it is the kind of detail a complaint is upheld on.

---

## Known gaps

Honest list, so nobody mistakes this procedure for an automated capability:

- **No self-service.** Every right above is exercised by a Super Admin on the
  person's behalf. There is no page where someone downloads their own data or
  closes their own account.
- **No export tooling.** Assembling an access request is manual SQL against the
  table list above, which will drift as the schema changes.
- **No request log.** Nothing records that a request arrived or was answered.
  Keep that register outside the application.

Closing the first two would be a real improvement if request volume grows. Until
then, this procedure is the control.
