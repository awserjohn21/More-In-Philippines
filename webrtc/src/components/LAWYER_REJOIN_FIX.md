# Lawyer Rejoin Bug — Root Cause & Fix

## Symptom

- Lawyer leaves a session → navigates to `/admin/dashboard`
- Clicks "Join Session" → silently redirected to `/home`, never enters the room
- Opening the session URL in a **new tab** worked fine (key diagnostic clue)

## Root Cause — Step-by-Step Fatal Sequence

1. Lawyer is in session: `authContext=null`, `role="admin"` — all guards pass, everything works.
2. Clicks "Leave Call" → `handleEndCall` → `navigate("/admin/dashboard", { replace: true })`.
3. `SessionPage` re-renders during the route transition. `?role=admin` is no longer in the URL → `role` becomes `null` mid-flight.
4. The client auth verify effect in `SessionPage.tsx` is guarded by `if (role === "admin" || hasVerifiedAuth.current) return;`. With `role=null` and `hasVerifiedAuth.current=false`, the guard releases.
5. `verify_bearer` fires with `X-Auth-Context: client`.
6. The lawyer also has client cookies (dual registration), so the request **succeeds**.
7. `setAuthContext("client")` overwrites the Zustand store and persists the value to `sessionStorage["auth.activeContext"]`.
8. Lawyer is now on `/admin/dashboard`. On the next rejoin click, `SessionPage` mounts with `role="admin"` but `authContext="client"` — the mismatch guard fires and calls `navigate("/home")`.
9. Lawyer is bounced in a loop and cannot re-enter the room.

**Why the new-tab workaround worked**: `sessionStorage` is per-tab. A fresh tab has no polluted `auth.activeContext`, so `authContext` is never overwritten and the lawyer joins cleanly.

## The Fix — One Line

In the admin-specific `useEffect` in `SessionPage.tsx` (the effect that runs when `role === "admin"`), add:

```ts
hasVerifiedAuth.current = true;
```

### Why this works

`hasVerifiedAuth` is a `useRef` that persists across re-renders of the same component instance. Once the admin effect confirms `role="admin"` and sets the ref to `true`, the client-verify effect's second guard (`|| hasVerifiedAuth.current`) returns early on **every subsequent render** — including the re-render where `role` transiently drops to `null` during the leave transition. `verify_bearer` never fires as client, `authContext` is never overwritten, and the lawyer rejoins cleanly.

## Files Modified

| File | Change |
|------|--------|
| `webrtc/src/components/SessionPage.tsx` | Added `hasVerifiedAuth.current = true;` in the admin `useEffect` |

## Key Invariant for Future Developers

The client-verify effect is designed for **anonymous visitors** who hit a session URL — it verifies them as a client if they have no other established role. The `hasVerifiedAuth` ref exists to prevent the effect from double-firing or from firing during route transitions.

The fix extends this invariant: once an admin session is confirmed, the ref is set immediately so the guard holds even through route exits where `role` briefly becomes `null`.

**Do not remove or reorder `hasVerifiedAuth.current = true` from the admin effect** without understanding this invariant. Removing it silently reintroduces the rejoin loop for any user who holds both lawyer and client credentials.
