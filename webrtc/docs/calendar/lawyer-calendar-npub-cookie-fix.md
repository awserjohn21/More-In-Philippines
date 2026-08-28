# Fix: LawyerCalendar "Cookie npub not found" timeout

## Context

`LawyerCalendar.tsx` fails to load calendar events with `Error: Cookie "npub" not found within timeout`, thrown by `waitForCookie('npub')` in `NostrCalendar.tsx`. Investigation confirms this is a standing bug, not something introduced by the in-progress feature work: **no code anywhere in the frontend or Rust backend ever sets a cookie named `npub`.** The lawyer login cookies that do exist (`access_token`, `refresh_token_lawyer`, set in `src-rust/src/components/authentication/lawyer_auth.rs`) are `http_only`, so they wouldn't be visible via `document.cookie` even if the name matched.

Because the npub wait and the API fetch are both inside one `Promise.all` inside a single `try/catch` (`LawyerCalendar.tsx:70-124`), the cookie timeout (5s) causes the *entire* calendar fetch to fail — including the API-backed unavailable slots that have nothing to do with Nostr. That's why "Upcoming Bookings" on the dashboard works fine: `AdminMain.tsx` fetches `/db_api/lawyer_unavailable_slots` directly, with no Nostr merge step and no cookie dependency at all.

The npub value the calendar needs is already available, reliably, from a source that survives a page refresh: `getNamespacedAccountInfo('lawyer')` (localStorage-backed, via `webrtc/src/components/Utils/AuthContext.ts`) stores `{ pubkey, signerType }` (NIP-07) or `{ pubkey, nsec, signerType }` (manual nsec) at login time (`Admin/Auth/login.tsx:109-110`, `:134-135`). The hex `pubkey` there converts to npub with `nip19.npubEncode(pubkeyHex)` — nostr-tools' own inverse of the `nip19.decode` already used in `LawyerCalendar.tsx`. This mirrors the existing precedent in `Client/Calendar/calendar.tsx`, which also derives npub from a locally-available source rather than a cookie.

The in-memory `useTokenState.getState().npub` was considered but rejected as the primary source: it's explicitly documented "not persisted" and resets to `null` on a hard refresh, which is exactly when `LawyerCalendar.tsx`'s mount-time `useEffect` needs it.

## Fix

**File: `webrtc/src/components/Admin/Calendar/LawyerCalendar.tsx`**

1. Import `getNamespacedAccountInfo` from `../../Utils/AuthContext`.
2. Replace the `waitForCookie('npub')` call (line 73) with deriving npub from local storage:
   ```ts
   const accountInfo = getNamespacedAccountInfo('lawyer');
   const pubkeyHex = accountInfo?.pubkey as string | undefined;
   if (!pubkeyHex) {
     throw new Error('No lawyer identity found. Please log in again.');
   }
   const npub = nip19.npubEncode(pubkeyHex);
   ```
   Fall back to `useTokenState.getState().npub` first if set (covers the brief window right after login before any refresh), then to the localStorage-derived value — i.e. try the in-memory value first, else derive from `pubkey`.
3. Use `npub` directly (already an npub string, no `nip19.decode` needed) when building `userPublicKey` for `fetchNostrCalendarEvents` — `nip19.decode(npub).data` at line 92 still applies since `fetchNostrCalendarEvents` wants the hex pubkey, not the bech32 npub. Simplify: since we now derive from `pubkeyHex` directly, pass `pubkeyHex` straight to `userPublicKey` and skip the encode/decode round trip entirely.

**File: `webrtc/src/components/Admin/Calendar/NostrCalendar.tsx`**

- Remove the now-unused `getCookie`/`waitForCookie` exports (lines 23-50) — dead scaffolding for a cookie mechanism that was never wired up on the write side. Confirm no other file imports them (only `LawyerCalendar.tsx` does, per investigation) before deleting.

## Verification

1. `npx tsc --noEmit` in `webrtc/` to confirm the import/type changes compile.
2. Run the app (`npm run dev`), log in as a lawyer (both NIP-07 extension and manual nsec paths if feasible), navigate to the admin calendar, and confirm:
   - No "Cookie npub not found" error in console.
   - Calendar loads both API-sourced unavailable slots and any Nostr-sourced events.
   - A hard refresh on the calendar page still loads events correctly (this is the scenario that broke with the in-memory-only `useTokenState.npub`).
3. `npm run lint` to catch unused-import issues from removing `waitForCookie`/`getCookie`.
