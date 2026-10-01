# Compliance

Documents a Host operating an MIL - Online instance needs in order to run it
lawfully under the Data Privacy Act of 2012 (RA 10173).

This is a legal aid platform. Its records show that a named person sought legal
help and why, alongside household finances, certificates of indigency and
identification documents — sensitive personal information by any reading of the
Act. Treat these as operating requirements, not paperwork.

| Document | What it is | Who uses it |
|---|---|---|
| [data-retention.md](./data-retention.md) | How long each kind of data is kept, split into what the code enforces and what is policy only | Host, DPO |
| [data-subject-requests.md](./data-subject-requests.md) | Answering an access, correction, erasure or portability request within the Act's 15 working days | DPO, Super Admin |
| [breach-response.md](./breach-response.md) | The 72-hour notification clock: contain, scope, notify | Incident lead, DPO |

The user-facing counterpart is the privacy notice at `/privacy`
(`src/components/Legal/PrivacyNotice.tsx`).

---

## Before accepting real client data

1. **Fill in every `PLACEHOLDER`.** The privacy notice needs the operating
   organisation's registered name and address and the Data Protection Officer's
   contact details; `breach-response.md` needs the incident contact list. An
   unnamed controller and an unreachable DPO are themselves breaches, so these
   are not formalities.
2. **Designate a Data Protection Officer**, and publish how to reach them.
3. **Check whether NPC registration applies.** Processing sensitive personal
   information of 1,000 or more individuals makes it mandatory, which is a
   plausible scale for a legal aid service.
4. **Decide a backup retention period.** Rotation already happens — a `pg_dump`
   runs before every deploy and the last 7 are kept (`scripts/deploy-roll.sh`).
   But 7 is a *count*, so the window swings with release cadence. Add a time
   bound alongside it and record the number in `data-retention.md`; 30 days is a
   reasonable default. The dumps hold the whole database in the clear and need
   encrypting at rest.
5. **Confirm the retention periods** in `data-retention.md` match the firm's own
   obligations. The values there are defaults and recommendations; where
   professional rules or the Rules of Court require longer, the longer period
   governs and the file should say so.

---

## Three things about this platform that change the usual answers

**Message contents cannot be produced.** Chat is end-to-end encrypted by default
and the servers never hold readable text. This is favourable — there is nothing
to leak, and nothing to hand over if compelled — but it also means a request to
export, correct or delete message contents cannot be satisfied, and that must be
said plainly rather than discovered mid-request.

**Nostr publication is irreversible.** A lawyer's public profile is published to
relays worldwide under their own key. It cannot reliably be deleted. This should
be disclosed to lawyers *before* they publish, not in answer to an erasure
request afterwards.

**Identity is a keypair, not a password.** Verifying a requester is unusually
strong — have them sign a challenge. But a compromised key cannot be reset: the
person must generate a new identity, and the old one stays compromised forever.
That shapes both breach notification and account recovery.

---

## Known gaps

Stated so nobody assumes more automation than exists:

- No self-service data export, account closure or consent dashboard. Every data
  subject right is exercised by a Super Admin on the person's behalf.
- No register of data subject requests or breaches inside the application. Keep
  both outside it.
- Audit logging is fire-and-forget, and its `category` constraint has silently
  dropped events three times. Absence of a log entry is not evidence that
  something did not happen — see `breach-response.md`.

---

## Planned

**Show the privacy notice in a dialog rather than navigating away.** Today the
consent banner links to `/privacy`, which leaves whatever the person was doing.
Reading it in place is better, particularly mid-signup.

Three constraints for whoever picks this up:

- **Keep the `/privacy` route.** A privacy notice needs a stable, linkable,
  bookmarkable URL — for the NPC, for anyone citing it, and for a person who
  wants to read it without first triggering a banner. The dialog is an additional
  surface, not a replacement.
- **Extract the content first.** `PrivacyNotice.tsx` is currently a page: it
  renders `PublicNav` and its own `Container`. Pull the body into a shared
  component that both the route and the dialog render, so the two cannot drift
  apart. Two copies of a legal notice is the failure mode to avoid.
- **The banner has no router context.** It is mounted in `main.tsx` beside
  `<Routes />`, which is where the Router lives, so anything it renders must not
  use react-router — a `RouterLink` there threw and white-screened the whole app
  once already (`1460908f`). A plain MUI `Dialog` is fine; a routed modal is not.
