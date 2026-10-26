# Compliance

Documents a Host operating an MoreInLaw - Online instance needs in order to run it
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

### Rework for global reach, not the Philippines alone

These four documents assume one controller under one law. The product is
intended to be used internationally — and each white-labelled Host is its own
controller in its own jurisdiction — so they need to become a jurisdiction-
neutral core plus thin per-jurisdiction annexes carrying the local timelines,
authority and lawful bases. Today a Host outside the Philippines has to mentally
translate every page.

**Do the inventory before the wording.** No accurate notice can be written for
any jurisdiction until it is settled exactly what is collected, where it goes,
who can read it and how long it is kept. The artefact for that is a **Record of
Processing Activities**, which is worth doing first for two reasons: GDPR
Article 30 requires one anyway, and it is the input counsel will ask for and
cannot produce themselves. They know the law; they do not know that
`screening_submissions.form_data` is a JSONB blob of household finances, or that
chat content genuinely never reaches the server. With the ROPA in hand the
notice becomes a translation job rather than an investigation.

Per processing activity it should record: the data, the table/column or bucket,
the purpose, who can access it, where it is stored geographically, the retention
and whether anything enforces it, and who it is disclosed to. All of that is
verifiable against the code and does not change by country — only the
obligations attached to it do.

Three things to settle early, because they change the scope rather than the
wording:

- **Which jurisdictions are actually in scope.** "Global" and "has EU users" are
  very different cost profiles. With no EU users yet, the expensive obligations —
  an Art. 27 EU representative, transfer impact assessments — do not bite, and
  the work is making the structure cheap to extend rather than extending it now.
- **Cross-border transfer.** The deployment runs in GCP `asia-southeast1`, and
  the Philippines holds no EU adequacy decision, so EU users' data leaving the
  EEA needs Standard Contractual Clauses. Paperwork, possibly a hosting decision;
  not a code change.
- **The Nostr tension, which is architectural rather than editorial.** Lawyer
  profiles are published to public relays worldwide, permanently, with no
  reliable delete. That is awkward to disclose under RA 10173 and harder to
  defend against a GDPR Art. 17 erasure request from an EU-based lawyer. Prior
  disclosure and consent is a serious argument, and the data is professional
  rather than private, but the answer shapes the wording rather than the reverse.
  Put it to counsel in the first conversation, not the fifth.

Where the line sits: the ROPA, the neutral core and the annex *structure* are
codebase work. Lawful bases, whether a given regime applies, transfer mechanisms
and Art. 9 conditions are legal judgments that need someone accountable for them
— and note that a circular number was cited wrongly once in drafting these
documents (16-01 for 16-03), which is exactly the error multiplying
jurisdictions multiplies.

### Let NIP-07 extension signers use MLS chat

Recorded because the opposite was believed for a while and acted on. MLS does **not**
require the user's Nostr secret key: its key schedule is independent of Nostr identity.
The coupling is ours, and it is thin.

The secret is used in exactly three places, each with a NIP-07 equivalent:

| Where | What for | NIP-07 |
|---|---|---|
| `mls-wasm/src/lib.rs` `sign_with_keys` | signs the key package event | `signEvent` |
| `mlsTransport.ts` `nip59.wrapEvent` | wraps a welcome | `nip44.encrypt` |
| `mlsTransport.ts` `nip59.unwrapEvent` | unwraps one | `nip44.decrypt` |

Everything else in the engine uses `public_key()`, which an extension supplies.

The real obstacle is that the WASM engine is deliberately synchronous (see the note at
the top of `lib.rs`), and NIP-07 is async -- every signature is a round trip to the
extension. Threading `async` through `wasm-bindgen` would change the crate's public API
and every caller.

**The cheap path avoids that entirely:** have `createKeyPackage` return the *unsigned*
event and let JS sign it with whichever signer the user has. The engine stays sync and
never needs the secret at all.

Rough shape: transport wrap/unwrap behind a signer interface, 2-4 hours; the unsigned
key package change, 1-2 days; wiring and tests, half a day. Call it 2-3 days. A
half-day spike proving an extension can sign a key package and wrap a welcome would
de-risk the rest.

Until it lands, extension users can sign in but have no chat. Say that in the UI rather
than letting it look broken.

### Show the privacy notice in a dialog rather than navigating away

Today the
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
