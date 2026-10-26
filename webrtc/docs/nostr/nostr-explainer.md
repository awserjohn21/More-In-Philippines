# Nostr, in Plain English (and how MoreInLaw - Online uses it)

> A no-jargon guide for anyone on the team who keeps hearing "Nostr" and isn't
> sure what it actually is. It explains the idea, shows exactly where MoreInLaw - Online
> relies on it today, and answers the common question: *"can we delete something
> once it's been sent to Nostr?"* (short answer: no, not reliably — see the
> [deletion section](#can-you-delete-something-youve-sent-to-nostr)).
>
> Where the shipped code differs from what the Security Plan *intends*, this doc
> says so — it describes what the app does **today**, not only the target design.

---

## TL;DR

- **Nostr is an identity system you own.** Instead of a username + password stored
  on our server, each account is a cryptographic **key pair**: a public `npub`
  (like a username anyone can see) and a secret `nsec` (like a password that also
  signs things).
- **MoreInLaw - Online uses Nostr for three things today:** logging in, publishing public
  **profiles**, and issuing the **"verified lawyer" badge**.
- **Chat is *not* Nostr by default.** Today messages go through our own server
  (encrypted at rest, but the server *can* read them). Nostr-based chat exists in
  the code but is switched off by default.
- **Anything published to Nostr is effectively permanent and public.** There is no
  reliable "undo." Don't put anything sensitive into a Nostr event.

---

## What is Nostr? (starting from zero)

Nostr stands for "Notes and Other Stuff Transmitted by Relays." Forget the name —
here's the whole idea in four pieces.

### 1. Keys: your identity is a pair of keys

When you make a Nostr account, your device generates two linked strings:

- **`npub`** — your **public** key. Think of it as your username or handle. It's
  safe to share; it's how others find and identify you. Example shape:
  `npub1q4eg9x…`.
- **`nsec`** — your **secret** key. Think of it as your password *and* your
  signature pen. Anyone who has your `nsec` can fully act as you. **It must never
  be shared.**

The magic property: you can **sign** a message with your `nsec`, and anyone can
check that signature using your `npub` — without ever seeing your `nsec`. That's
how Nostr proves "yes, this really came from that account" without a central
password database.

### 2. Relays: dumb public bulletin boards

A **relay** is just a simple server that stores messages and hands them out when
asked. Key points:

- There are **many** relays, run by **many different people**. No single company
  owns "Nostr."
- Relays don't verify who you are — they just accept **signed** messages and pass
  them along.
- Your app talks to **several relays at once**, so your messages spread and stay
  available even if one relay goes down.

Because your data lives on relays you don't control (and gets copied across many of
them), **you can't force it to disappear** — this is the crux of the deletion
question later.

### 3. Events: signed messages with a "kind"

Everything on Nostr is an **event** — a small JSON message signed by your `nsec`.
Every event has a **kind**, which is just a number saying *what type* of thing it
is. A few you'll see in MoreInLaw - Online:

| Kind | What it is |
|---|---|
| `0` | **Profile** metadata (display name, bio, picture) |
| `30777` | MoreInLaw - Online's custom **"verified lawyer" badge** (not a public standard) |
| `5` | A **deletion request** — "please remove event X" (relays may ignore it) |

### 4. NIPs: the rulebook

**NIP** = "Nostr Implementation Possibility" — the numbered specs that define how
standard things work (e.g. NIP-09 is the deletion-request spec). You don't need to
memorize them; just know that when someone says "NIP-XX," they mean "the agreed
way to do that thing."

### Why MoreInLaw - Online chose this

Nostr gives users an identity **they own and carry with them**. A lawyer's account
isn't locked inside one MoreInLaw - Online server — the same key pair works across
independent "Host" instances, and their public profile lives on relays rather than
in one company's database. That portability is the whole point of MoreInLaw - Online's
federation model.

---

## How MoreInLaw - Online uses Nostr today

Here's every place Nostr shows up, and — importantly — whether it's **live** or
**planned**.

| Feature | Uses Nostr for | Status |
|---|---|---|
| **Login** | Proving you own your account | ✅ Live |
| **Profiles** | Publishing your public name/bio (kind 0) | ✅ Live |
| **Lawyer badge** | The "verified lawyer" attestation (kind 30777) | ✅ Live |
| **Chat** | End-to-end messaging | ⚙️ Off by default (server-side chat is used instead) |

### Login (challenge–response)

You don't type a password. Instead:

1. You enter your `npub`. The server sends back a random **challenge** string
   (`global_auth.rs`).
2. Your browser **signs** that challenge with your `nsec` and sends the signature
   back.
3. The server checks the signature against your `npub` (`verify_signature` in
   `global_auth.rs`). If it matches, you're in, and the server gives your browser a
   normal session token (a JWT) for the rest of your visit.

The server only ever stores your **public** `npub` — never your `nsec`.

### Profiles (kind 0)

When you sign up, your app publishes a **kind-0** event with your display name and
basic info to the relays (`NostrUtilsMan.ts`). Other parts of the app (like lawyer
listings) read those events back to show your profile (`NostrUtilsGlobal.ts`). This
is why lawyers "own" their profile data — it lives on public relays, not just our
database.

### The lawyer badge (kind 30777)

When a lawyer is verified, MoreInLaw - Online issues a custom **kind-30777** event that
acts as a signed "this account is a verified lawyer" stamp. It's an
**addressable/parameterized-replaceable** event, issued server-side only —
our backend signs and publishes it (`services/nostr_badge.rs`, fired from
`approve_lawyer()` when Super Admin or a Paralegal approves the lawyer's
application). There is no client-callable endpoint that can trigger or sign
this event. This is a *proprietary* kind (other Nostr apps won't recognize
it). There's a separate companion doc,
[`lawyer-badge-architecture.md`](../badges/lawyer-badge-architecture.md), that covers the
badge design in depth.

### Chat (mostly *not* Nostr, today)

This is the most common point of confusion, so to be clear:

- **By default, chat does not use Nostr.** Messages go through MoreInLaw - Online's own
  server and are stored encrypted at rest (AES-256-GCM, `message_crypto.rs`). This
  is **not** end-to-end encryption — the platform *can* read message content (for
  compliance/audit).
- Nostr-native private messaging (and a more advanced encrypted-group system called
  **Marmot/MLS**) **exists in the code but is turned off** behind a configuration
  switch (`VITE_CHAT_TRANSPORT`). It's in progress, not the live default.

### Relays we use

MoreInLaw - Online ships with a default set of public relays (e.g. `wss://relay.damus.io`,
`wss://nos.lol`, `wss://relay.primal.net`, and others), plus a local development
relay. Two practical notes for developers:

- The default relay list is currently **duplicated in several files** rather than
  one central place (`NostrUtilsMan.ts`, `NostrUtilsGlobal.ts`, `NostrStates.tsx`,
  and a couple of feature pages).
- Relay URLs are matched as **exact strings**. A trailing slash difference
  (`wss://nos.lol/` vs `wss://nos.lol`) counts as a *different* relay. If a
  profile update "doesn't stick" after a refresh, mismatched relay URLs are the
  usual culprit.

---

## Your keys & staying safe

- Your **`npub`** is public — share it freely.
- Your **`nsec`** is the keys to the kingdom. Anyone with it can log in as you,
  edit your profile, and sign things in your name. **Never** paste it into a
  website, email, or chat. Store it in a password manager.
- If you lose your `nsec`, there is no "forgot password" that can recover the key
  itself — recovery depends on account-level re-verification, not key recovery.

> **Current limitation (honest note).** The Security Plan's target design is that
> the server generates your `nsec`, encrypts it at rest (Argon2), and unlocks it
> with your password. **The shipped code does not do this yet:** the `nsec` is
> currently generated in your browser and stored there in **plain text**
> (`localStorage`). Until that's hardened, treat the browser you signed up on as
> holding the actual key. This is a known gap, not the intended end state.

---

## Can you delete something you've sent to Nostr?

**Short answer: no — not reliably.** There are two separate reasons, and both matter.

### Reason 1 — This is how Nostr *fundamentally* works

- Your events are **signed and copied across many independent relays** run by
  different people. There is no central "delete" button because there's no central
  owner.
- Nostr *does* have a "deletion request" (a **kind-5 / NIP-09** event) that says
  "please remove event X." But it's a **request, not a command** — relays are free
  to ignore it, and any relay, archive, or app that already copied your event can
  keep it.
- So even in a perfectly built app, **deletion on Nostr is best-effort at best.**
  Once something is out, assume it's out for good.

### Reason 2 — MoreInLaw - Online reality (today)

- MoreInLaw - Online currently has **no "delete my account" feature at all**, and **no
  code that sends NIP-09 deletion requests**. (Verified across the codebase.)
- That means today, nothing gets retracted: a published **profile** (kind 0), your
  **relay lists**, and the **lawyer badge** (kind 30777) all remain on the public
  relays indefinitely.

### What you *can* vs *can't* control

| | Can it be removed? |
|---|---|
| Data in **MoreInLaw - Online's own database** (the account row, encrypted fields) | ✅ Yes — once a delete-account flow is built, it can be erased from our servers |
| Events already **published to Nostr relays** (profile, badge, relay lists) | ❌ No — copies live on relays outside our control; a deletion request is best-effort only |

### The practical rule

> **Treat anything published to Nostr as public and permanent.** Don't put
> sensitive personal data in a Nostr profile or any Nostr event. Sensitive
> material (case files, ID documents, private messages) belongs in MoreInLaw - Online's
> controlled database, **not** on public relays.

This is also why the lawyer badge is designed so the platform's own database — not
the Nostr event — is the source of truth for whether a badge is still valid: the
Nostr copy can't be reliably pulled back, so the app re-checks the account's
current status instead of trusting the old event. (See the badge doc's
"Revocation & linkage" section, and the Security Plan's account-retirement rule
in §2.5.)

---

## Glossary

- **npub** — your **public** key / handle. Shareable.
- **nsec** — your **secret** key. Signs things and unlocks your account. Never share.
- **relay** — a public server that stores and forwards Nostr events. Many exist; no
  central owner.
- **event** — a signed JSON message. The basic unit of everything on Nostr.
- **kind** — a number on each event saying what type it is (0 = profile, etc.).
- **NIP** — "Nostr Implementation Possibility," a numbered spec for standard behavior.
- **kind 0** — profile metadata (name, bio, picture).
- **kind 30777** — MoreInLaw - Online's custom "verified lawyer" badge (not a public standard).
- **kind 5 / NIP-09** — a "please delete this event" request; relays may ignore it.

---

## Where this lives in the code (for developers)

- **Login / signature check:** `webrtc/src-rust/src/components/authentication/global_auth.rs`
  (challenge + `verify_signature`) and the per-role `verify_*_login` handlers.
- **Key generation (client):** `webrtc/src/components/Client/Auth/CGenerateKey.tsx`,
  `webrtc/src/components/Admin/Auth/signup/accountCreation.tsx`.
- **Publishing/reading Nostr events:** `webrtc/src/components/Utils/NostrUtilsMan.ts`
  (publish), `NostrUtilsGlobal.ts` (fetch), relay state in
  `webrtc/src/components/States/NostrStates.tsx`.
- **Lawyer badge signing:** `webrtc/src-rust/src/components/authentication/lawyer_auth.rs`.
- **Chat encryption (server-side default):** `webrtc/src-rust/src/components/services/message_crypto.rs`.
- **Related docs:** [`lawyer-badge-architecture.md`](../badges/lawyer-badge-architecture.md),
  `docs/plan-docs/MIL-Online Security.md`, `docs/plan-docs/MIL-Online User Stories.md`.
