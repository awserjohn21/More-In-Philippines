# White Noise / Marmot on the Web: Feasibility Plan

**Status: a plan for a small validation step. Nothing is committed.** This proposes
a short proof of concept before any large build, so we can decide with evidence.
The existing Nostr chat plan (`docs/chat-nostr-epic.md`) stays in place and is not
changed by this. Companion docs: `docs/chat-marmot-research.md`,
`docs/chat-architecture-decision.md`.

## The question we are answering

Can we run the same encryption that White Noise uses (the Marmot protocol, which
is MLS over Nostr) **inside our web chat**? Our lawyer-client chat lives on the
MIL - Online bookings page, which is a web page, both in a normal browser and
inside the MIL - Offline (VD) mobile app's WebView. So the real question is whether
that strong encryption can run in a web page, with our own UI on top.

## What the code review found (why it looks possible)

We studied the actual White Noise code. The encryption logic is **not locked
inside their app**. It is a reusable Rust toolkit called **MDK (Marmot Development Kit)**, built on a
standard, well-reviewed cryptography library called **OpenMLS**. Three things make
a web version realistic:

- The core toolkit has **no always-on server piece** inside it. That was the main
  thing that would have blocked running it in a browser.
- Its **storage is swappable**, and a simple non-database version already exists.
  So we can plug in the browser's own database instead.
- It only needs the network for sending and receiving, which we can do in
  JavaScript like the rest of our app.

In short: we can **reuse the proven encryption** and only rebuild the storage and
networking parts using browser equivalents. We do not have to reinvent the
cryptography.

## Plain definitions

- **WebAssembly:** a way to run Rust code safely and quickly inside a web browser.
- **IndexedDB:** the database built into every browser; where a web page stores
  data on the device.
- **MLS:** an open international standard for encrypted messaging, designed to
  handle groups well. Think of it as the next generation after Signal's
  encryption.
- **Forward secrecy:** if someone steals today's keys, they still cannot read
  yesterday's messages.
- **Post-compromise security:** after a key leak, the system heals so future
  messages become safe again.

## Step 1: a small proof of concept (rough estimate: about 2 to 4 days)

**Goal:** prove the encryption toolkit can run in a browser. This is throwaway
code, just to learn. This needs one developer comfortable with Rust and
WebAssembly tooling.

Tasks:
1. Compile the encryption toolkit (`mdk-core`) to WebAssembly, with media features
   turned off to keep it small and simple.
2. Use the existing simple (non-database) storage first, so we test the encryption
   on its own.
3. In a tiny test page: create two identities, form an encrypted group, send one
   message, and decrypt it, entirely in the browser.
4. Run that same test **inside the VD WebView**, not just a desktop browser.
5. Check how the toolkit's storage connects to the browser database (IndexedDB),
   and confirm data survives a reload.

**Success looks like:** it compiles to WebAssembly, the encrypt-and-decrypt
round-trip works in a real browser, and we have a clear path to save data in
IndexedDB.

**Output:** a short feasibility report: yes or no, any blockers found, and an
honest effort estimate for the full build.

## Step 2 and beyond (only if Step 1 passes; outline, not committed)

Build the real web chat: the encryption toolkit running as WebAssembly, an
IndexedDB store for the messages, Nostr relay send and receive done in
JavaScript, and our own React UI, wired into the bookings-page chat. Reuse our
existing relay code. Then test it in three steps, from easy to strict. First, our
own clients talking to each other, which is all the product actually needs. Next,
our client against a small reference program built from the same toolkit, as a
cheap correctness check. Finally, and only before any real client use, our client
exchanging messages with the actual White Noise app as a gold-standard check.
Talking to White Noise proves our build is correct; it is not a product
requirement. After that, get a security review. Media (images, files) comes in a
later phase.

## How this relates to the current plan

The Nostr NIP-17 web chat in `docs/chat-nostr-epic.md` stays the near-term and
fallback path, and we do not remove it. If the proof of concept succeeds,
Marmot/MLS may replace NIP-17 for the web chat, because it is stronger (it adds
forward secrecy and group chat). We make that call only after the proof of
concept.

## Scope: this is the web path (and what to expect for native VD mobile)

**This plan is for the web.** It covers the chat on the MIL - Online bookings page,
which runs in a browser and inside the VD WebView. It is web code.

A **native VD mobile** version is a separate path, for later. Short version of
what to expect:

- It would not need WebAssembly. VD is built on Tauri, so it can use the Rust
  toolkit directly.
- Storage would be the device's own database (SQLite), and keys could use the
  phone's secure keychain. That is stronger than the browser.
- The UI can still be our own.
- It is a bigger, later effort and a separate decision.
- Both paths use the same protocol and toolkit, so the work is not wasted. The web
  proof of concept also lowers the risk for the native version later.

## Risks (in plain terms)

- Media files (images) may complicate the WebAssembly build, so we turn them off
  for now and add them later.
- Connecting the toolkit's storage to the browser database is the trickiest part,
  and it is exactly what the proof of concept checks first.
- The protocol is still pre-release and can change.
- The full build is a multi-week effort that needs careful testing and a security
  review. Reusing the proven encryption reduces, but does not remove, that work.

## The decision after the proof of concept

Go or no-go on the full web build. If no-go, we continue with the NIP-17 plan for
the web chat.

## References

- White Noise app and Rust core: https://github.com/marmot-protocol/whitenoise ; https://github.com/marmot-protocol/whitenoise-rs
- MDK toolkit and Marmot spec: https://github.com/marmot-protocol/mdk ; https://github.com/marmot-protocol/marmot
- NIP-EE (MLS over Nostr): https://nips.nostr.com/ee
- MLS standard: IETF RFC 9420
