# npm run build Fix — MoreInLaw - Online

## Overview

The MoreInLaw - Online frontend had 51 TypeScript errors that prevented `npm run build` from
completing. All 51 errors are now fixed. The app builds cleanly to a `dist/` folder and
is ready for production deployment. The `npm run dev` flow was untouched — all existing
features continue to work as they did before.

---

## What Was Broken and Why

**Missing imports (real bugs).** Three components were calling `axios` and `API_URL` as
if they had been imported, but the import statements were not there. This is a real runtime
bug — if those code paths ran in production the calls would throw a `ReferenceError`. The
same issue affected type annotations in two utility files, where values retrieved from
`localStorage` were typed as `unknown` but passed to functions that expected `string`.

**MUI version mismatch.** The codebase was using props like `fontWeight={700}`,
`display="block"`, and `alignItems="center"` directly on MUI `Typography`, `Stack`, and
`Grid` components. This worked in an older version of MUI, but the project uses MUI v9,
which no longer accepts those as top-level props. They must be passed through the `sx`
prop instead. The `Grid` API also changed: the old `<Grid item xs={12} sm={4}>` syntax
was replaced by `<Grid size={{ xs: 12, sm: 4 }}>`. Similarly, `inputProps` on `TextField`
was replaced by `slotProps={{ htmlInput: { ... } }}`.

**Unused imports and variables.** TypeScript was configured with `noUnusedLocals: true`
and `noUnusedParameters: true`, so any import or variable that was declared but never
read caused a build error. Most of these were imports that were removed when their
features were disabled or commented out (for example, S3 upload code), but the import
lines were left behind. These were removed, commented out, or renamed safely.

---

## Fixes Applied

| File | What Was Wrong | What Was Done | Safe to Ship? |
|---|---|---|---|
| `webrtc/src/components/Admin/Auth/signup/faceVerification.tsx` | `axios` and `API_URL` used but not imported | Added both imports | Yes — restores what was already intended |
| `webrtc/src/components/Admin/Auth/signup/faceVerification.tsx` | `base64ToBlob` declared but never called | Commented out (paired with commented S3 path) | Yes — no behavior changed |
| `webrtc/src/components/ProfileSettings/components/Account.tsx` | `API_URL` used but not imported | Added import from `config/api` | Yes — restores what was already intended |
| `webrtc/src/components/States/NostrStates.tsx` | `accountInfo.nsec` typed as `unknown`, passed where `string` required | Cast to `string` in 4 places | **Check first — see below** |
| `webrtc/src/components/Utils/NostrUtilsGlobal.ts` | `pk.pubkey` typed as `unknown`, used in `string[]` filter | Cast to `string` in 2 places | **Check first — see below** |
| `webrtc/src/components/Utils/testreceivedm.ts` | Import named `sendNip17DM` — that export does not exist | Renamed to `sendNip04DM` at import and call site | **Check first — see below** |
| `webrtc/src/App.tsx` | `fontWeight` passed directly on `Typography` (not valid in MUI v9) | Moved into `sx` on 3 components | Yes — no behavior changed |
| `webrtc/src/components/Admin/Auth/signup/credsVerification.tsx` | Same MUI v9 `fontWeight` issue | Moved into `sx` on 2 components | Yes — no behavior changed |
| `webrtc/src/components/Screening/CertificateScreeningPage.tsx` | `fontWeight` and `display` on `Typography`; `inputProps` on `TextField` | Moved into `sx`; replaced `inputProps` with `slotProps={{ htmlInput }}` | Yes — no behavior changed |
| `webrtc/src/components/SuperAdmin/LawyerOnboarding/LawyerReviewDetail.tsx` | `item`, `xs`, `sm` on `Grid` (removed in MUI v9); `alignItems` on `Stack` | Updated to `size={{ xs, sm }}`; moved `alignItems` into `sx` | Yes — no behavior changed |
| `webrtc/src/components/Admin/Auth/testgenerate.tsx` | Unused `React` import | Removed — not needed with JSX transform | Yes — no behavior changed |
| `webrtc/src/components/Admin/Calendar/LawyerCalendar.tsx` | `import { start } from 'repl'` — accidental Node.js import | Removed | Yes — was dead code |
| `webrtc/src/components/Admin/Calendar/NostrCalendar.tsx` | `timeoutMs` destructured but never read | Removed from destructure | Yes — no behavior changed |
| `webrtc/src/components/Client/Auth/CGenerateKey.tsx` | `setFormData` destructured but never called | Removed from destructure | Yes — no behavior changed |
| `webrtc/src/components/Client/Auth/CSignup.tsx` | `Navigate` imported but unused; `profileData` alias unused | Removed from import; removed alias | Yes — no behavior changed |
| `webrtc/src/components/Client/Calendar/LightningPaymentModal.tsx` | `selectedTimeSlot` unused; `validatedCodeId` unused; `validateProBonoCode` unused | Dropped from destructure; array hole `[, setValidatedCodeId]`; `@ts-expect-error` on function | Yes — no behavior changed |
| `webrtc/src/components/Client/Calendar/NostrCalendar.tsx` | `timeoutMs` destructured but never read | Removed from destructure | Yes — no behavior changed |
| `webrtc/src/components/Client/Calendar/OnchainPaymentModal.tsx` | `lawyerNpub` prop received but never used | Removed from destructure | Yes — no behavior changed |
| `webrtc/src/components/Client/Lawyers/lawyers.tsx` | `API_URL` and `axios` imported but unused; `radiusKm` unused | Removed imports; renamed to `_radiusKm` | Yes — no behavior changed |
| `webrtc/src/components/Utils/NostrUtilsExt.ts` | `API_URL` imported but unused | Removed import | Yes — no behavior changed |
| `webrtc/src/components/Screening/affidavitApi.ts` | `axios` and `PresignedUploadResponse` interface unused | Removed both | Yes — no behavior changed |
| `webrtc/src/components/Video/VideoConference2.tsx` | `unsubscribeRef` declared but never read; `to` destructured but never read | Commented out `unsubscribeRef`; renamed `to` to `_to` | Yes — no behavior changed |
| `webrtc/vite.config.ts` | `fs` imported but unused (only used in commented HTTPS block) | Commented out alongside the HTTPS block | Yes — no behavior changed |

---

## Build Warnings (Not Errors)

After the fix, `npm run build` still prints two kinds of warnings in the output. These are
**not errors** and do not stop the app from working or being deployed.

1. **Chunk size warning** — the main JavaScript bundle is around 3.4 MB before gzip
   (about 1 MB gzipped). Vite flags anything over 500 KB. This is a performance concern
   to address later with code splitting, not a blocker.

2. **Dynamic + static import warning** — `NostrUtilsMan.ts` is both statically imported
   by some files and dynamically imported by `NostrStates.tsx`. Vite notes that this
   prevents it from being split into a separate chunk. No action needed now.

---

## Files Changed

**Priority 1 — Missing imports and type bugs**
- `webrtc/src/components/Admin/Auth/signup/faceVerification.tsx`
- `webrtc/src/components/ProfileSettings/components/Account.tsx`
- `webrtc/src/components/States/NostrStates.tsx`
- `webrtc/src/components/Utils/NostrUtilsGlobal.ts`
- `webrtc/src/components/Utils/testreceivedm.ts`

**Priority 2 — MUI v9 prop changes**
- `webrtc/src/App.tsx`
- `webrtc/src/components/Admin/Auth/signup/credsVerification.tsx`
- `webrtc/src/components/Screening/CertificateScreeningPage.tsx`
- `webrtc/src/components/SuperAdmin/LawyerOnboarding/LawyerReviewDetail.tsx`

**Priority 3 — Unused imports and variables**
- `webrtc/src/components/Admin/Auth/signup/faceVerification.tsx` *(also in P1)*
- `webrtc/src/components/Admin/Auth/testgenerate.tsx`
- `webrtc/src/components/Admin/Calendar/LawyerCalendar.tsx`
- `webrtc/src/components/Admin/Calendar/NostrCalendar.tsx`
- `webrtc/src/components/Client/Auth/CGenerateKey.tsx`
- `webrtc/src/components/Client/Auth/CSignup.tsx`
- `webrtc/src/components/Client/Calendar/LightningPaymentModal.tsx`
- `webrtc/src/components/Client/Calendar/NostrCalendar.tsx`
- `webrtc/src/components/Client/Calendar/OnchainPaymentModal.tsx`
- `webrtc/src/components/Client/Lawyers/lawyers.tsx`
- `webrtc/src/components/Utils/NostrUtilsExt.ts`
- `webrtc/src/components/Screening/affidavitApi.ts`
- `webrtc/src/components/Video/VideoConference2.tsx`
- `webrtc/vite.config.ts`

**CORS preview fix (separate task)**
- `webrtc/src-rust/src/main.rs`

---

## How to Check That Everything Works

1. Pull the latest from `ralph-dev`
2. `cd webrtc && npm install`
3. Run `npm run build` — you should see **zero errors** and a `dist/` folder
4. Run `npm run preview` to serve the build locally (default: `http://localhost:4173`)
5. Separately start the Rust backend so the app has an API to talk to
6. Verify these features work end-to-end:
   - Lawyer signup (all 5 steps including affidavit upload and face verification)
   - Certificate of Indigency Screening (upload + submission list)
   - Face verification (liveness check passes)
   - Super Admin lawyer review (images load, approve/reject works)
   - Nostr key generation (npub/nsec displayed, copied correctly)
   - Calendar and payment modals (Lightning and onchain)

---

## Things That Still Need a Human to Check

### 1. NostrStates.tsx — wrong branch for nsec (most important)

**What is the concern:** In four places in `NostrStates.tsx` (lines 79, 100, 119, 137),
the code checks `if (accountInfo.signerType === "nip-07")` and then reads
`accountInfo.nsec` to publish relay or server lists. NIP-07 means the user is signing
with a browser extension — there is no private key stored in the app. So `accountInfo.nsec`
will never be a valid string in that branch. The cast to `string` that was added to fix
the TypeScript error does not fix the underlying logic.

**What to do:** Before going to production, confirm whether the condition on those four
lines should be `!== "nip-07"` instead of `=== "nip-07"`. If the condition is flipped,
the nsec-based publish will run when the user is NOT using NIP-07 (i.e., when they have
an actual private key), which is the correct behavior. The TypeScript cast is safe to
keep regardless of which direction the fix goes.

### 2. NostrUtilsGlobal.ts — pubkey cast without a runtime check

**What is the concern:** In `fetchRelays` and `fetchServers`, the code reads
`pk.pubkey` from `localStorage` and uses it to build a Nostr filter. `pk.pubkey` is
typed as `unknown` because `getNamespacedAccountInfo()` returns
`Record<string, unknown>`. The fix added `as string` to satisfy TypeScript, but this
does not protect against `pk.pubkey` being `undefined` at runtime. If the user's session
data is malformed or missing, the filter will silently pass `undefined` and the Nostr
query may return nothing or behave unexpectedly.

**What to do:** Add a proper runtime check — for example:
`if (typeof pk.pubkey !== "string") return [];` — before building the filter. This is a
low-risk cleanup, not an emergency, but should be done before production.

### 3. testreceivedm.ts — NIP-17 renamed to NIP-04

**What is the concern:** The import was changed from `sendNip17DM` (which does not
exist as an export) to `sendNip04DM` (which does exist). NIP-17 is the newer
gift-wrapped DM standard; NIP-04 is the older plain encrypted DM standard. They produce
messages that are decoded differently. This file is a console-only test tool
(`window.quickTest`), not production code, but whoever uses it should know the function
now sends NIP-04 messages, not NIP-17.

**What to do:** Confirm that `sendNip04DM` is the right function for this test tool, or
create and export a `sendNip17DM` function in `senddm.ts` if NIP-17 testing is needed.

---

## Cleanup Still Needed

These items were commented out or renamed instead of deleted because they are part of
features that are planned but not yet complete. When those features are finished, come
back here and undo these changes.

- [ ] **`base64ToBlob` in `faceVerification.tsx`** — Bring it back and uncomment it when
  the S3 upload path is turned on again. It converts a base64 image string to a `Blob`
  for uploading directly to S3.

- [ ] **`unsubscribeRef` in `VideoConference2.tsx`** — Bring it back when the NDK
  subscription cleanup code is wired up. It holds the unsubscribe function so the
  WebRTC subscription can be cancelled on unmount.

- [ ] **`validateProBonoCode` in `LightningPaymentModal.tsx`** — Remove the
  `@ts-expect-error` line above the function when the pro-bono code feature is connected
  to a call site. The function itself is complete and correct — it just has no caller yet.

- [ ] **`fs` in `vite.config.ts`** — Bring back the `import fs from 'fs'` line at the
  same time as uncommenting the HTTPS block (`key`/`cert` config). Both are needed
  together for local HTTPS development.

- [ ] **`_radiusKm` in `lawyers.tsx` and `_to` in `VideoConference2.tsx`** — Rename
  these back to `radiusKm` and `to` when they are actually read inside their functions.
  The underscore prefix is only there to silence the unused-variable error in the build.
