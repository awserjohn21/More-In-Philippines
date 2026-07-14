# White Noise / Marmot on the Web: Proof-of-Concept Findings

**Status: proof of concept complete. Result: it works (go).** This reports the
outcome of Step 1 in `docs/chat-marmot-feasibility-plan.md`. Nothing here is
committed into the app; the test code is throwaway and lives outside the repo.

## Result in one line

The White Noise encryption toolkit (`mdk-core`, which is MLS over Nostr) **runs in
WebAssembly**, and a full create-group, encrypt, join, and decrypt cycle
**completed successfully in a JavaScript + WebAssembly environment**.

## What we proved

- The toolkit compiles to WebAssembly (`wasm32`).
- Two identities were created, an encrypted group was formed, a message ("Hi
  Bob!") was encrypted by one side and **correctly decrypted by the other**, all
  through the WebAssembly build.
- The same flow first passed as a normal (native) program, then again as
  WebAssembly, so the behavior matches.
- The optimized WebAssembly file is about **2.4 MB** (and that still includes
  image code we did not need; it can be trimmed later).
- A browser test page (`index.html`) is built and ready to open in a real browser
  and inside the VD WebView for a visual confirmation.

## Blockers we hit and fixed

Both were configuration issues, not code changes to the toolkit:

1. **The encryption library needed its browser switch turned on.** OpenMLS has a
   "js" feature that adds a browser-compatible timer and random-number source. We
   enabled it. Fixed.
2. **Random-number sources needed browser backends.** Three versions of the
   randomness library were present; we pointed each at the browser's secure
   random source. Fixed.

No changes were needed inside `mdk-core` itself. We reused it as-is.

## The storage question (the part we were most unsure about)

The toolkit's storage is **synchronous**, and the browser's database (IndexedDB)
is asynchronous, which would normally clash. But the toolkit ships an in-memory
store with **snapshot and restore** built in. So the plan is clean: keep the live
state in memory, load a snapshot from IndexedDB when the chat opens, and save a
snapshot after changes. We do not need any awkward bridge. Confirmed by reading
the code.

## What this does NOT yet prove (the remaining build work)

The proof of concept validated the hard, risky core. A shippable web chat still
needs:

- Sending and receiving the messages over Nostr relays (done in JavaScript).
- Saving and loading state in IndexedDB using the snapshot approach above.
- Key handling, our own React UI, and wiring into the bookings-page chat.
- Testing: our clients talking to each other, then to a reference build, then to
  the real White Noise app; plus a security review before any client use.

## Effort estimate (now grounded)

The cryptography and protocol, the hardest and riskiest part, is proven and
reused, not rebuilt. The remaining work is mostly normal app plumbing (relay
messaging, storage, UI) plus testing. A realistic estimate for a working web chat
built this way is **a few weeks for one capable developer**, followed by interop
testing and a security review before production.

## Recommendation

This clears the feasibility gate. Using the White Noise toolkit in WebAssembly for
our web chat is **viable**. The decision to proceed to the full build is yours;
if yes, the next step is the Step 2 build outlined in the feasibility plan. If we
hold, the NIP-17 plan remains the fallback for the web chat.

## How it was tested (for developers)

- Throwaway crate reused `mdk-core` + `mdk-memory-storage`, exposing one function
  that runs the whole round-trip.
- Native check: `cargo test` passed (`native_roundtrip ... ok`).
- WebAssembly check: built with `wasm-pack` (Node target), then run under Node,
  output `"Hi Bob!"` with a success exit.
- A browser build (`wasm-pack --target web`) plus `index.html` is ready for the
  in-browser and VD-WebView confirmation.
- All artifacts are in a scratch folder outside the repo; `mdk-core` /
  `mdk-memory-storage` (both **MIT**, on MIT OpenMLS) were used as dependencies,
  not copied into the project. (The AGPL-3.0 code is the separate White Noise
  *app*/`whitenoise-rs`, which the PoC does not use.)
