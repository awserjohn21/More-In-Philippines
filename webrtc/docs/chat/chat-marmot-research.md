# White Noise / Marmot: Research and Direction

**Status: research only.** This is a study to inform a later decision. Nothing is
committed, and the existing Nostr chat plan (`chat-nostr-epic.md`) continues
unchanged. Companion docs: `chat-architecture-decision.md`,
`chat-nostr-epic.md`.

> **Update (superseded by `chat-marmot-decision.md`):** the
> Recommendation and "Where each option fits" below concluded "keep NIP-17 for
> the web; Marmot is a future native-only option." That conclusion has been
> **reversed for the web** because two of its premises changed:
> (a) **Licensing (Roadblock 1) was a misidentification** — the MDK toolkit
> (`mdk-core`) and OpenMLS are **MIT** (only the White Noise *app*/`whitenoise-rs`
> is AGPL), so `mdk-core` can be reused directly and the web app stays proprietary
> (no clean-room, no open-sourcing needed); and (b) **interop became a forcing
> function** — VD-mobile is
> committing to `whitenoise-rs`/MLS, and since NIP-17 and MLS are different
> protocols on the same `nsec`, the web must also speak MLS or a user gets two
> mutually-unreadable inboxes across platforms. **Decision: pivot the web chat to
> Marmot/MLS; NIP-17 becomes the fallback.** The research below stays as the
> historical record.

## Why this doc

The attorney suggested we look at replicating **White Noise**
(https://github.com/marmot-protocol/whitenoise) on MoreInLaw - Offline. This explains
what White Noise actually is, how it compares to our current chat plan, and the
real roadblocks, so we can choose a direction with eyes open.

## What White Noise is (in plain words)

- It is a **private messenger app** built on Nostr.
- It runs on the **Marmot protocol**, which is **MLS (Messaging Layer Security)
  running over Nostr**. (MLS is an open international standard, IETF RFC 9420.)
- It gives **end-to-end encryption** with two strong extra properties (see below)
  and supports **group chats**, not just one-to-one.
- It is built with **Flutter** (the app screens) plus a **Rust core**. It runs on
  **Android and iOS** today; desktop and web are planned.
- It is **pre-production** (still in active development).
- It is licensed **AGPL-3.0** (a strict open-source "copyleft" license; this
  matters a lot for us, see Roadblock 1).

## Plain definitions

- **MLS:** an open standard for encrypted messaging, designed to handle groups
  efficiently. Think of it as the next generation after Signal's encryption.
- **Forward secrecy:** if someone steals today's keys, they still cannot read
  yesterday's messages.
- **Post-compromise security:** after a key leak, the system heals itself so
  future messages become safe again.
- Together, those last two are the gold standard for secure messaging.

## How it compares to our current plan

- Our current plan (the AD Nostr chat epic) uses **NIP-17**: good end-to-end
  privacy for one-to-one chats, but **no forward secrecy**.
- **Marmot/MLS is stronger:** it adds forward secrecy, post-compromise security,
  and proper group chat.
- It also **replaces the "Double Ratchet" idea** we had parked for research
  (T6 in the epic). MLS is the better, more standardized way to get forward
  secrecy on Nostr, so if we ever go for top-tier encryption, this is the path,
  not Double Ratchet.

## The three roadblocks (must be resolved before any build)

1. **Licensing (most important for a law firm).** White Noise and its code are
   **AGPL-3.0**, a strict copyleft license. If we copy or link their code into
   MoreInLaw - Offline, we would likely be **forced to open-source our own app**, and
   AGPL's network clause is especially aggressive. For a proprietary firm
   product, that is probably unacceptable. **The clean alternative is to adopt
   the open protocol, not their code:** Marmot is an open specification and MLS is
   an open standard, so we could build on a permissively licensed MLS library
   (for example OpenMLS — confirmed **MIT**) and write the Nostr part ourselves.
   That avoids the AGPL problem but is real engineering work.

   > **Correction (see the decision doc §5):** this roadblock rested on a misidentification.
   > Only the White Noise **app** (`whitenoise`/`whitenoise-rs`) is AGPL-3.0; the
   > **MDK toolkit (`mdk-core`) and OpenMLS are MIT** (verified via GitHub license
   > API + crates.io). We reuse `mdk-core` (MIT) directly — no clean-room, and
   > **the MoreInLaw - Online web app stays proprietary** (no AGPL, no open-sourcing).
   > The "adopt the open protocol, not their code" instinct above still holds; it
   > just isn't forced by licensing, because the toolkit is already MIT.
2. **Different technology stack.** White Noise is **Flutter + Rust**.
   MoreInLaw - Offline is **Tauri** (Rust core + web frontend). We cannot drop White
   Noise in as-is. "Replicating it" realistically means **reusing the Rust/MLS
   core inside VD's Tauri backend and building our own web UI** on top. That is a
   significant effort, not a copy-paste.
3. **Maturity and scope.** MLS-over-Nostr is cutting-edge and still evolving, and
   a native Marmot-based messenger is a much larger project than the web chat we
   already planned.

## Where each option fits — SUPERSEDED (see chat-marmot-decision.md)

> **Current direction:** Marmot/MLS is the **web** chat transport (via
> `mdk-core`-over-WASM), not native-only; NIP-17 is the fallback. The original
> split below (NIP-17 = web, Marmot = native-only) no longer holds.

- **AD chat (NIP-17)** is **web content**. It runs in the browser and inside the
  VD WebView. It is the **near-term path** for the WebView MVP and continues
  unchanged.
- **Marmot/MLS (White Noise style)** is **native**. It would be the **future,
  native MoreInLaw - Offline messenger**: the strongest-security option, and the right
  place for SQLite-class native storage too, if and when we decide to go native.

## Recommendation — SUPERSEDED (see chat-marmot-decision.md)

> **Current decision: pivot the web chat to Marmot/MLS; NIP-17 is the fallback.**
> The feasibility study this section called for was done (the AD-54 PoC passed),
> and the licensing roadblock turned out not to exist for the toolkit — MDK
> (`mdk-core`) and OpenMLS are MIT (only the White Noise app is AGPL). The
> original "keep NIP-17 for web, Marmot native-only" recommendation below is kept
> for history.

- **Keep the AD NIP-17 web chat moving** for the WebView MVP. It serves the
  near-term need and is the lower-risk path.
- **Treat Marmot/MLS as the future native-VD option.** Before any build, run a
  short feasibility study to answer the three roadblocks: the licensing path
  (build from the open protocol vs anything that touches AGPL code), reusing the
  Rust/MLS core under Tauri, and the true effort and maturity.
- **Do not pause current work** for this.

## Open questions to decide later

- Are we willing to build a Marmot/MLS client from the open protocol (to avoid
  AGPL), given the larger effort?
- Is a fully native MoreInLaw - Offline messenger a goal worth the investment, or is the
  web chat enough for our clients and lawyers?
- Do we actually need **group chat**? MLS's biggest advantage is groups; if we
  only ever need one-to-one, NIP-17 may be sufficient.

## Sources

- White Noise app: https://github.com/marmot-protocol/whitenoise ; https://www.whitenoise.chat/
- White Noise Rust core: https://github.com/marmot-protocol/whitenoise-rs
- Marmot protocol spec: https://github.com/marmot-protocol/marmot
- NIP-EE (MLS over Nostr): https://nips.nostr.com/ee
- MLS standard: IETF RFC 9420
