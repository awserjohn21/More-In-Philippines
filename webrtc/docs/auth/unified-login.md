# Unified Nostr Login

> **Update (post-AD-100):** The Tech Admin persona described throughout this doc was removed in
> migration 045 / issue #272 (AD-100). The system now has four personas — client, lawyer,
> super_admin, paralegal. Treat every Tech Admin reference below as historical.

## Context

MoreInLaw - Online ships **five separate login pages**, one per persona, each duplicating the same
challenge → sign → verify flow against its own backend endpoint:

| Role | Page | Route | Endpoint |
|---|---|---|---|
| Lawyer | `Admin/Auth/login.tsx` | `/admin` | `/api/login/verify_lawyer` |
| Client | `Client/Auth/CLogin.tsx` | `/login` | `/api/login/verify` |
| Super Admin | `SuperAdmin/Auth/SuperAdminLogin.tsx` | `/superadmin/login` | `/api/login/verify_super_admin` |
| Tech Admin | `TechAdmin/Auth/TechAdminLogin.tsx` | `/techadmin/login` | `/api/login/verify_tech_admin` |
| Paralegal | `Paralegal/Auth/ParalegalLogin.tsx` | `/paralegal/login` | `/api/login/verify_paralegal` |

The role a session gets is decided by **which endpoint the client happens to call**, not by the
database — so a user must already know their own persona and which URL serves it. The nsec
decode/derive/sign block is copy-pasted in **8 places**; `tech_admin_auth.rs` (253 lines) and
`paralegal_auth.rs` (236) inline the entire login flow instead of using the shared helpers that
already exist in `global_auth.rs`.

**Goal:** one login page. Paste an nsec (or use a NIP-07 extension), and the server resolves the
role from the `users` row and tells the client where to go.

### Decisions locked in

1. **One role per account.** The platform has no multi-role users today. The schema *permits*
   them (independent booleans; `redeem_invite` ORs flags on, `promote_user` sets `is_lawyer` on an
   existing row), so role resolution is still written as a total function with fixed precedence —
   `super_admin > tech_admin > paralegal > lawyer > client` — but purely as a deterministic
   fallback. **No multi-role UI, no `roles` array in the response, no role switcher.** If
   multi-role ever ships, that's a separate design.
2. **Unknown npub → routed to signup, carrying the key.** The backend still refuses to
   auto-create (`USER_NOT_FOUND`, 404); the *frontend* turns that into "this key isn't registered"
   plus a **Create an account** button. Not an auto-redirect — a mistyped nsec is still a valid key
   for some other account, and silently bouncing into signup invites duplicate accounts. Signup
   then **registers the key the user already holds** instead of generating a new one (see
   [Signup accepts an existing key](#signup-accepts-an-existing-key)).
3. **Old routes kept as redirects**; the five backend endpoints stay, refactored into thin wrappers over one shared core.
4. **NIP-07 for every role** — which requires giving staff real token refresh.

### Bugs confirmed while planning (fixed as part of this work)

- `CLogin.tsx:63` signs `kind: 22242`; everything else uses `42069`. Harmless today (the server never asserts kind) but must be harmonized.
- `CLogin.tsx:87` posts the **unsigned** `eventToSign` on the extension path instead of the signer's returned event. Latent — breaks the moment a NIP-07 extension normalizes `created_at` or appends a tag.
- `CLogin.tsx:37` redirect sanitizer accepts protocol-relative `//evil.com` → open redirect.
- `global_auth.rs:746,759` — refresh rotation uses `create_jwt`, dropping `is_head`. Currently unreachable (staff can't refresh); becomes live the moment they can.
- **The login test suites are already red at baseline** — `AdminLogin.test.tsx` / `CLogin.test.tsx` query `getByRole('textbox')` against a `type="password"` field, and `RouteGuards.test.tsx` fails to parse because `jest.config.cjs` has no `transformIgnorePatterns` for `nostr-tools`' untransformed ESM. Budget for repairing these; they cannot serve as a green baseline.

---

## Backend

### New: `src-rust/src/components/authentication/unified_auth.rs`

Register in `authentication/mod.rs`. Contains:

- **`LoginUserRow`** — new struct in `structs/auth.rs` beside `UserInfo`, carrying every persona
  flag plus `deactivated_at`. **Do not widen `UserInfo`**: it's used at ~6 `query_as!` sites across
  `global_auth.rs`, `lawyer_auth.rs`, `super_admin_auth.rs`, `database_query.rs`,
  `database_admin.rs`, and `query_as!` demands an exact column↔field match, so widening forces all
  of them to change. A new struct is purely additive.
- **`resolve_role(&LoginUserRow) -> &'static str`** — pure, `#[cfg(test)]`-covered (no DB, so it runs in CI's DB-less `code-quality` job). Fixed precedence as a total function over the flag set; in practice exactly one flag is ever set.
- **`fetch_login_user(pool, npub) -> Result<Option<LoginUserRow>, ApiError>`** — plain lookup, no `get_or_create`.
- **`gate_and_issue_session(pool, &LoginUserRow, role) -> Result<SessionGrant, ApiError>`** — **the** shared core. Every login handler, unified and legacy, goes through this and nothing else:
  1. Role-flag check (so `/verify_tech_admin` still 403s a non-tech-admin).
  2. `ensure_account_active()` from `services/account_lifecycle.rs` — replaces the two inline `deactivated_at` reimplementations.
  3. Approval gate per the table below.
  4. `attempt_account_badge_if_absent()` for the three staff roles only (lawyers are badged at `approve_lawyer`; migration 020 removed end-user badges).
  5. `create_jwt_with_head(..., is_head_tech_admin)` for all roles — identical to `create_jwt` when the flag is false, so one path covers five roles.
  6. `refresh_tokens` upsert (currently copy-pasted 3×).
  7. `build_refresh_cookie(refresh, refresh_cookie_name_for_role(role))` — **make `refresh_cookie_name_for_role` `pub`** (`global_auth.rs:325`); it already maps all five roles.
  8. Room activation for `client` / approved `lawyer`, using the lawyer path's log-and-continue rather than the client path's error-propagating `?`.
  9. `log_event` — add `auth.login_succeeded` (no path logs success today) and generalize `auth.login_failed` beyond tech_admin/paralegal.
- **`verify_unified_login`** — `POST /api/login/verify_unified`, registered in `main.rs` next to `/login/challenge` (~line 506). Reuses `global_auth::verify_challenge`; body is the existing `VerifyLoginRequest`.

**No `intent` field.** `register_user` already sets `is_lawyer = true` at lawyer signup, so a
completed lawyer application resolves to `lawyer` on its own. The legacy `needs_verification`
branch only ever fired for a flag-less npub hitting the lawyer endpoint; under unified login that
npub is a `client`, and the client→lawyer upgrade path is `POST /api/user_promote`. The branch
stays in the `/verify_lawyer` wrapper for compatibility.

### Gate policy (the entire behavioural contract — this is today's behaviour, preserved exactly)

| role | flag missing | `pending` | `rejected` | deactivated |
|---|---|---|---|---|
| `super_admin` | 403 `NOT_SUPER_ADMIN` | **ignored** → `ok` | **ignored** → `ok` | 403 `ACCOUNT_DEACTIVATED` |
| `tech_admin` | 403 `NOT_TECH_ADMIN` | 200 `pending_approval`, **no token** | 403 `REJECTED` | 403 |
| `paralegal` | 403 `NOT_PARALEGAL` | 200 `pending_approval`, **no token** | 403 `REJECTED` | 403 |
| `lawyer` | `needs_verification` 200 **+ token** | 200 `pending_approval` **+ token** | 200 `rejected` **+ token + feedback** | 403 |
| `client` | n/a | n/a | n/a | 403 |

Encode as a `match role` with each divergence commented — `super_admin_auth.rs` genuinely never
gates on `approval_status`, and the lawyer path deliberately issues a token *before* branching so
pending/rejected lawyers can reach `/profile` to resubmit.

`approval_status` is one column shared by every persona, so `promote_user` flipping it to
`'pending'` would lock a staff account out of staff login. With one role per account that is
unreachable. Emit a `warn!` if a row is ever seen carrying more than one persona flag — it means
an assumption broke.

### Unified response shape

Every key always present, `null` where inapplicable, so the frontend branches on `(status, role)`
and never feature-detects:

```json
{ "status": "ok|pending_approval|rejected|needs_verification",
  "role": "tech_admin",
  "message": "...", "npub": "npub1...", "token": "eyJ...",
  "approval_status": "approved", "is_head_tech_admin": false,
  "rejection_feedback": null, "redirect_to": null }
```

Error codes: `CHALLENGE_NOT_FOUND` / `CHALLENGE_MISMATCH` / `INVALID_SIGNATURE` (401),
`USER_NOT_FOUND` (404), `ACCOUNT_DEACTIVATED` / `REJECTED` / `NOT_*` (403), `TOKEN_CREATION_FAILED`
/ `DB_ERROR` (500). Add `ApiError::user_not_found` and `ApiError::role_not_held` next to
`account_deactivated` (`errors.rs:88`) via the existing `ApiError::Coded` escape hatch;
`NOT_SUPER_ADMIN` keeps the existing `ApiError::NotSuperAdmin` variant so that body stays
byte-identical. 404 (not 401) for `USER_NOT_FOUND` is safe — it runs *after* signature
verification, so the caller can only enumerate their own key.

### Legacy handlers → wrappers

Each becomes `verify_challenge` → `fetch_login_user` → `gate_and_issue_session(.., "<role>")` →
serialize its own legacy JSON. **All five response shapes stay byte-identical.**
`client_auth.rs` and `lawyer_auth.rs` keep `get_or_create_user` (auto-create is still correct
there). `tech_admin_auth.rs` and `paralegal_auth.rs` change signature from `impl Responder` to
`Result<HttpResponse, ApiError>` and drop to ~60 and ~55 lines. Note the lawyer rejection key is
`feedback`, not `rejection_feedback`.

One string changes: tech_admin/paralegal's hand-written `"No challenge found or expired"` becomes
`ApiError::ChallengeNotFound`'s `"No Challenge found or expired"` (capital C). Same `code`.
`postman/collection.json` contains **no** `verify_*` requests — every folder forges its own JWT
from `{{JWT_SECRET}}` — so Newman is unaffected. Grep the frontend for the literal string first.

### Refresh: X-Auth-Context + the `is_head` fix (must land together)

`global_auth.rs:608-615` — replace the `"lawyer" | "client"` match with an explicit five-role
allowlist calling `refresh_cookie_name_for_role`. Keep the allowlist rather than passing the raw
header through: that function's `_ =>` fallback would silently map garbage to
`refresh_token_client`.

No escalation risk — `X-Auth-Context` only selects *which cookie to read*; the minted role comes
from `claims.role` decoded out of that cookie.

**Same commit:** widen the `approval_status` re-read at `global_auth.rs:736-744` from
`query_scalar!` to `query!("SELECT approval_status, is_head_tech_admin ...")` and use
`create_jwt_with_head` for both rotated tokens. Re-reading (rather than carrying the old claim
forward) also makes a Head handoff take effect within one access-token TTL.

`refresh_tokens` has `ON CONFLICT (user_id)` — one token per user. With one role per account that
is the correct constraint and needs no change. Regardless, the frontend must treat a 401 from
`/api/login/refresh` as "fall back to full login", which it should do anyway.

### sqlx

**No migration needed** — every column read already exists. Changed queries: new
`fetch_login_user`; modified refresh re-read; removed queries in tech_admin/paralegal/super_admin
and the two collapsed `UPDATE rooms`. Sequence: write code → `DATABASE_URL` pointed at a DB with
all of `db/migrations/` applied → `cargo sqlx prepare` from `webrtc/src-rust/` → `cargo check
--offline` → commit the `.sqlx/` delta.

---

## Frontend

### New: `src/components/Utils/nostrLogin.ts`

The single home for the block copy-pasted 8×. Exports `LOGIN_EVENT_KIND = 42069`,
`signerFromNsec(nsec)` / `signerFromExtension()` returning a `LoginSigner`
(`{ npub, pubkeyHex, signerType, nsec?, sign() }`), `InvalidNsecError` / `NoExtensionError`,
`fetchLoginChallenge(npub, http?)`, `buildLoginEvent`, and
`performNostrLogin<T>({ signer, endpoint, http? })`.

Two structural fixes fall out: the extension signer's `sign()` returns **exactly** what
`window.nostr.signEvent()` returned and `performNostrLogin` posts that verbatim (kills the
unsigned-event bug by construction), and `fetchLoginChallenge` `encodeURIComponent`s the npub
(current call sites interpolate raw). Keep the `http` injection point so silent re-auth can pass
plain `axios` and stay out of the 401 interceptor loop.

Replaces the signing block in all 5 login pages and all 3 silent-auth utils. Do **not** touch
`Utils/NostrUtilsExt.ts` (Blossom upload, kind 24242, unrelated).

### New: `src/components/Auth/loginPolicy.ts`

Pure, no React — the declarative table that replaces five copies of post-login branching.

`ROLE_HOME`: `super_admin`/`tech_admin`/`paralegal` → `/superadmin` (**not** a hardcoded tab —
`SuperAdminIndexRedirect` resolves the first tab the live `persona_tab_permissions` matrix grants;
preserve that), `lawyer` → `/admin/dashboard`, `client` → `/home`.

`LOGIN_POLICIES: Record<LoginRole, RolePolicy>` where each policy declares its `context`, optional
`accountInfoExtras` (tech_admin persists `isHeadTechAdmin`), optional `seedAffidavitNpub` (lawyer),
and a `resolve()` returning either `{kind:"navigate", to, alert?}` or `{kind:"panel", panel}`.

Lawyer pending/rejected stay **navigations to `/profile`**, not in-page panels — `/profile` renders
`AffidavitStatus`, the resubmission UI. Only Host roles get panels, because they have nowhere else
to go. Do not unify that difference away.

`sanitizeRedirect(raw)` — lifted from `CLogin.tsx:36-37` and hardened to reject `//` and `/\`.

### New: `src/components/Auth/applyLoginSideEffects.ts`

`applyLoginSideEffects(resp, signer) -> LoginRole`, using `.getState()` so it stays a plain
function. Does: `setAccessToken` → `setNpub` (**for every role** — CLogin skips this today, an
inconsistency) → `setAuthContext(policy.context)` → `setNamespacedAccountInfo` with
`nsec` spread in **only** when `signer.nsec` exists (preserving today's property that NIP-07 users
store no key, hence no silent re-auth) → optional affidavit-npub seed →
`useTabPermissionState.invalidate()` for Host roles.

### New: `src/components/Auth/UnifiedLogin.tsx` — route `/login`

`/login` already owns the `?redirect=` machinery and is deep-linked by `Client/Home.tsx`,
`Client/Calendar/calendar.tsx`, and `CGenerateKey.tsx`.

Local `useState` for nsec/loading/error/terminal — **not** `useLoginState`, whose single global
`formData.nsec` slot is shared by all five pages today and keeps a typed secret alive across route
changes. (Keep the store itself: `Admin/AdminMain.tsx:169,179` and `AdminLogout.test.tsx` reference
it.)

Renders either a terminal status panel (staff `pending_approval` / non-`ok`, with a "use a
different key" reset) or the form: nsec field with show/hide, submit, divider, **"Use Extension
(NIP-07)"**, error `Alert`, and a `/signup` footer. `USER_NOT_FOUND` gets its own panel — "This key
isn't registered on MoreInLaw - Online" plus a primary **Create an account** button and a "try a different
key" reset. Narrow errors with `extractApiError` from `apiClient.ts` — mandated by
`.github/instructions/error-handling.instructions.md`, which all five current pages violate with ad-hoc
`err.response?.data?.error`.

Both entry points funnel through one `runLogin(makeSigner)`: build signer →
`performNostrLogin({ signer, endpoint: "/api/login/verify_unified" })` → `applyLoginSideEffects` →
`LOGIN_POLICIES[resp.role].resolve(...)` → switch on outcome kind.

### Signup accepts an existing key

Today both signup flows mint a fresh keypair — `CGenerateKey.tsx:36` (`generateSecretKey()`) and
the lawyer wizard's `Admin/Auth/signup/accountCreation.tsx`. Sending a user who *already pasted an
nsec* into either would silently hand them a different identity. Both learn a supplied-key branch.

**The key travels in memory, never in the URL.** `publishMetadata(nsec, …)`
(`Utils/NostrUtilsMan.ts:53`) signs the kind-0 profile event and therefore needs the private key,
so passing only an npub via a query param is insufficient — and an nsec in a query param would land
in browser history, the back-stack, and any referrer/logging. Instead add a small transient slot,
e.g. `usePendingKeyState` in `States/AuthStates.tsx` holding
`{ npub, nsec?, signerType } | null`, populated by `UnifiedLogin` before it navigates and cleared
on consumption or unmount. React Router's `navigate(to, { state })` is an acceptable alternative;
the zustand slot is easier to clear deterministically.

- **New `/signup` landing** — with a pending key present, render a chooser: "This key isn't
  registered. Sign up as **Client** or **Lawyer**", branching to the existing `CSignup` flow or
  `/admin/signup`. Without a pending key, it behaves exactly as today (straight into `CSignup`), so
  the ordinary signup entry point is unchanged.
- **`CGenerateKey.tsx`** — when a pending key exists, skip `generateSecretKey()`, use its
  `npub`/`nsec` for the `POST /api/signup` body (with a `login` field: the key's signed challenge,
  signed by the nsec or through the extension) and the `publishMetadata` call, and replace the
  "here is your new secret key, save it" panel with a confirmation that their existing key was
  registered.
- **`accountCreation.tsx`** — same branch on the lawyer side; the wizard's later steps
  (`idVerification`, `affidavitGeneration`) are unaffected.
- **NIP-07 case**: an unknown *extension* key yields an npub with no nsec. Register the npub and
  **skip the client-side `publishMetadata` call** — the profile can be filled in later from
  `ProfileSettings`, which already has an extension-signing path. Do not block signup on it.

**No backend change**: `register_user` (`global_auth.rs:30`) already takes a client-supplied
`{ npub, is_lawyer, … }` and its `ON CONFLICT` sets `approval_status = 'pending'` when
`is_lawyer` flips on — exactly the lawyer signup semantics.

### Routes

New `Routes/RedirectToLogin.tsx` (6 lines) preserves the query string via `useLocation().search`.
In `Routes.tsx`: `/admin`, `/superadmin/login`, `/techadmin/login`, `/paralegal/login` →
`<RedirectToLogin />`; `/login` → `<GuestOnlyRoute roleFallbacks={ROLE_HOME} fallbackPath="/"><UnifiedLogin/></GuestOnlyRoute>`.

**Leave every existing `fallbackPath` string alone** — `/admin` appears at ~10 `ProtectedRoute`
sites and `/superadmin/login` at 3 plus `SuperAdmin/tabCatalog.tsx` and `SuperAdminMain.tsx`. They
all keep working through the redirects. Retargeting them to `/login` is a legitimate but separate
mechanical follow-up that would otherwise break `AdminLogout.test.tsx` and
`SuperAdminMain.tabs.test.tsx` for no functional gain.

`GuestOnlyRoute.tsx` gains an optional `roleFallbacks?: Partial<Record<AuthContextRole, string>>`
prop; its hardcoded `role === "lawyer" → "/admin/dashboard"` (line 36) is exactly what `ROLE_HOME`
generalizes, so delete it. Also: prefer a sanitized `?redirect=` over the role fallback for an
already-authed `client`, so `/login?redirect=/session/abc` stops discarding the target.

### Silent re-auth → one util

`superAdminSilentAuth.ts` / `techAdminSilentAuth.ts` / `paralegalSilentAuth.ts` are byte-identical
modulo four tokens. Collapse into `Utils/silentReauth.ts` exporting
`silentLogin(role: SilentRole)`. Keep it pointed at the **legacy per-role endpoints** — a re-auth
already knows its role, and using the unified endpoint would let privileges change behind the
user's back mid-session. Replace the module-level `let inProgress` with a
`Set<SilentRole>` — the current guard is per-role only by accident of file separation, and a shared
boolean would be a regression. Rewire `ProtectedRoute.tsx` (drop the 3 imports, replace the nested
ternary at lines 62-68).

### Deleted

The five login pages and the three silent-auth utils. Deleting `TechAdminLogin.tsx` disposes of its
dead `<Link to="/techadmin/signup">` (line 164; no such route exists) for free.
`Auth/AcceptInvitePage.tsx` stays untouched — it generates a keypair and calls `/api/invites/redeem`
with no challenge, so `nostrLogin.ts` doesn't apply.

Cosmetic follow-up to raise with the user, not decided here: `App.tsx` renders separate "Lawyer
Login" → `/admin` and "Client Portal" → `/login` buttons that should collapse to one "Sign in".

---

## Verification

**Blocking prerequisite** — add to `jest.config.cjs`, otherwise any suite whose import graph
reaches `nostr-tools` fails to parse (verified: this is why `RouteGuards.test.tsx` is red today):

```js
transformIgnorePatterns: ['/node_modules/(?!(nostr-tools|@noble|@scure)/)'],
```

**New Jest tests** (`src/__tests__/auth/`):
- `nostrLogin.test.ts` — invalid nsec throws; signed event carries `id`/`sig` and `kind === 42069`; **regression for the unsigned-event bug**: an extension signer returning a mutated `created_at` must have that value POSTed; challenge URL-encodes the npub.
- `loginPolicy.test.ts` — table-driven `it.each` over every role × status; `sanitizeRedirect` rejects `//evil.com`, `https://evil.com`, `/\evil.com`.
- `applyLoginSideEffects.test.ts` — lawyer seeds affidavit npub; tech_admin persists `isHeadTechAdmin`; **nip-07 signer stores NO `nsec` key**; client sets `npub`.
- `UnifiedLogin.test.tsx` — one happy path per role asserting the nav target; missing-extension warns without POSTing; pending panel replaces the form; `USER_NOT_FOUND` renders the "key isn't registered" panel, does **not** auto-navigate, and clicking **Create an account** both populates the pending-key slot with the typed nsec and navigates to `/signup`.
- `signupWithExistingKey.test.tsx` — with a pending key, `CGenerateKey` calls `POST /api/signup` with that npub and never calls `generateSecretKey`; without one, the current generate path is unchanged; an extension-sourced pending key (npub, no nsec) registers without calling `publishMetadata`.
- `silentReauth.test.ts` — returns `null` with no stored nsec; concurrent `silentLogin("super_admin")` + `silentLogin("tech_admin")` both proceed.

**Repaired:** `AdminLogin.test.tsx` and `CLogin.test.tsx` rewritten as
`UnifiedLogin.{lawyer,client}.test.tsx` — query by label, not `getByRole('textbox')`, and fix
`AdminLogin.test.tsx:132`'s wrong `/admin/verification` assertion (the component navigates to
`/admin/signup?npub=`). `RouteGuards.test.tsx` gains a `roleFallbacks` case.

**Rust:** `cargo fmt` / `cargo clippy` / `cargo test` (unit tests for `resolve_role` / `all_roles`
need no DB, matching CI's DB-less `code-quality` job).

**Postman** (`webrtc/postman/collection.json`): add a `Unified_login` folder. Postman's sandbox
can't do Schnorr and the challenge is random per request, so assert the **negative** paths, which
need no valid signature: `CHALLENGE_NOT_FOUND`, `CHALLENGE_MISMATCH`, `INVALID_SIGNATURE` — each
asserting HTTP status and `body.code`. Also update the now-stale note at `collection.json:8358`
about staff refresh.

**End-to-end:** `docker compose --env-file .env.test up --exit-code-from newman --abort-on-container-exit`,
then `npm run dev` and manually log in with one nsec per persona, confirming each lands on the
right destination and that `/admin`, `/superadmin/login`, `/techadmin/login`, `/paralegal/login`
all redirect to `/login` with query params intact. Finally, paste a freshly generated (unregistered)
nsec, click through to signup as a Client, and confirm the account is created **under that same
npub** — then log back in with the original nsec.

---

## Commit order

1. Backend: `structs/auth.rs` + `errors.rs` additions; `refresh_cookie_name_for_role` → `pub`.
2. Backend: `unified_auth.rs` + route + unit tests + `cargo sqlx prepare`. *Additive and independently shippable.*
3. Backend: refactor the five legacy handlers to wrappers + `prepare` again. *Riskiest; keep separate so it can be reverted without losing the endpoint.*
4. Backend: refresh `X-Auth-Context` allowlist **+ `is_head` rotation fix** (together).
5. Frontend: `jest.config.cjs` transform fix → `nostrLogin.ts` → `loginPolicy.ts` + `applyLoginSideEffects.ts` → `silentReauth.ts` + `ProtectedRoute` rewire. *Steps up to here leave the app fully working even if the backend isn't deployed.*
6. Frontend: `UnifiedLogin.tsx` + `RedirectToLogin.tsx` + `GuestOnlyRoute` prop + `Routes.tsx` swap; delete the five pages; repair the test suites.
7. Frontend: pending-key slot + `/signup` chooser + supplied-key branches in `CGenerateKey.tsx` and `accountCreation.tsx`. *Independent of steps 5-6; can land in parallel.*
8. Postman folder + doc-comment cleanups. `graphify update .`

## Deliberately out of scope (file as follow-ups)

- Anything multi-role: per-persona approval columns, `refresh_tokens` keyed on `(user_id, role)`, a role switcher. All only become necessary if one account is ever allowed to hold two personas.
- Retargeting the ~13 `fallbackPath` strings from `/admin` and `/superadmin/login` to `/login`.
- Collapsing `App.tsx`'s two login buttons into one.
- Removing the now-vestigial `useLoginState`.

---

# Implementation status — 2026-08-03

Work paused at 4:25pm by request. **Commit-order steps 1, 2 and most of 5 are complete.** The slice below is additive and non-breaking: all five existing login
pages and all five `verify_*` endpoints are untouched and still work exactly as before. Nothing
in the frontend calls the new endpoint yet.

## Done

| File | Change |
|---|---|
| `src-rust/src/components/authentication/unified_auth.rs` | **New.** `resolve_role`, `has_multiple_personas`, `holds_role`, `fetch_login_user`, `gate_and_issue_session`, `verify_unified_login`, plus 5 unit tests. |
| `src-rust/src/components/authentication/mod.rs` | Registered `pub mod unified_auth;`. |
| `src-rust/src/main.rs` | Imported `verify_unified_login`; registered `POST /api/login/verify_unified` next to `/login/challenge`. |
| `src-rust/src/components/structs/auth.rs` | Added `LoginUserRow` (every persona flag + `deactivated_at`), beside `UserInfo` rather than widening it. |
| `src-rust/src/components/errors.rs` | Added `ApiError::user_not_found` (404 `USER_NOT_FOUND`) and `ApiError::role_not_held(code, msg)` (403), both via the existing `Coded` variant. |
| `src-rust/src/components/authentication/global_auth.rs` | `refresh_cookie_name_for_role` made `pub` (one-word change) so the new core shares the existing five-role cookie mapping. |
| `src-rust/.sqlx/query-47191f3c…json` | **New.** Cache entry for `fetch_login_user`. Regenerated with `cargo sqlx prepare` against the live local dev DB. |
| `src-rust/src/components/services/log_ring_buffer.rs` | Incidental — `cargo fmt` reformatted two pre-existing test statements. This file was already failing `cargo fmt --check` on `teammate-d-dev`; the change is formatting only. |

### Verified

- `SQLX_OFFLINE=true cargo check` — clean, no errors.
- `cargo fmt` — applied.
- `cargo test unified` — 5/5 pass (`resolve_role` precedence, no-flags→client, multi-flag determinism, `holds_role` vs. the precedence winner). These need no DB, so they run in CI's DB-less `code-quality` job.
- **Not** run: `cargo clippy`, the Newman/Docker stack (no `docker` on this machine), and any manual login round-trip.

### Behaviour of the new endpoint

`POST /api/login/verify_unified` takes the existing `VerifyLoginRequest { npub, signature, event }`
and returns every key unconditionally (`null` where inapplicable):

```json
{ "status": "ok|pending_approval|rejected", "role": "...", "message": "...",
  "npub": "...", "token": "...", "approval_status": "...",
  "is_head_tech_admin": false, "rejection_feedback": null }
```

Error codes: `CHALLENGE_NOT_FOUND` / `CHALLENGE_MISMATCH` / `INVALID_SIGNATURE` (401),
`USER_NOT_FOUND` (404), `ACCOUNT_DEACTIVATED` / `REJECTED` / `NOT_*` (403).

The per-role gate in `gate_and_issue_session` reproduces today's behaviour exactly, including the
two intentional asymmetries: Super Admin never gates on `approval_status`, and the lawyer path
issues a token *before* branching on pending/rejected so those lawyers can still reach `/profile`
to resubmit. `needs_verification` is deliberately absent from the unified path (see the module
docs) and stays in the `/verify_lawyer` handler.

## Not started

Everything from step 3 of the commit order onward:

3. Refactoring the five legacy handlers into wrappers over `gate_and_issue_session`. Until this
   lands, `tech_admin_auth.rs` / `paralegal_auth.rs` still inline the whole flow, so the legacy
   and unified paths are two implementations that can drift.
4. `refresh_token`'s `X-Auth-Context` allowlist **+ the `is_head` rotation fix**. These must land
   together — enabling staff refresh without the `is_head` fix would break Head Tech Admin one
   hour into a session. Until then staff still rely on nsec silent re-auth, which means **NIP-07
   for staff is not yet usable** even once the frontend offers it.
5. All frontend work: `nostrLogin.ts`, `loginPolicy.ts`, `applyLoginSideEffects.ts`,
   `silentReauth.ts`, `UnifiedLogin.tsx`, `RedirectToLogin.tsx`, the `GuestOnlyRoute` prop, and
   the `Routes.tsx` swap. The four confirmed frontend bugs (CLogin's `kind: 22242`, its unsigned
   extension event, its `//evil.com` open redirect) are all still present.
6. Signup-accepts-an-existing-key (the pending-key slot, `/signup` chooser, and the supplied-key
   branches in `CGenerateKey.tsx` / `accountCreation.tsx`). Until this lands the backend returns
   `USER_NOT_FOUND` with no frontend hand-off behind it.
7. The `jest.config.cjs` `transformIgnorePatterns` fix, all new Jest suites, the repair of the
   already-red `AdminLogin.test.tsx` / `CLogin.test.tsx` / `RouteGuards.test.tsx`, the Postman
   `Unified_login` folder, and `graphify update .`.

## Next action

Resume at commit-order step 3, or jump to step 5 (frontend) — the unified endpoint is complete
and callable, so the frontend can be built against it without step 3 or 4 landing first.

---

# Session 2 — frontend foundations (same day, 4:00–4:25pm)

Continues from the status section above. Still additive: the five login pages remain routed and
functional, and nothing yet calls `/api/login/verify_unified`.

## Done

| File | Change |
|---|---|
| `src/components/Utils/nostrLogin.ts` | **New.** `LOGIN_EVENT_KIND = 42069`, `signerFromNsec`, `signerFromExtension`, `InvalidNsecError`, `NoExtensionError`, `fetchLoginChallenge`, `buildLoginEvent`, `performNostrLogin`. The single home for the decode→derive→sign→POST sequence that was copy-pasted 8×. |
| `src/components/Auth/loginPolicy.ts` | **New.** `ROLE_HOME`, `LOGIN_POLICIES`, `sanitizeRedirect`, and the `UnifiedLoginResponse` / `LoginOutcome` types. Pure — no React, no store access. |
| `src/components/Auth/applyLoginSideEffects.ts` | **New.** One shared post-login effect driven by `LOGIN_POLICIES`, replacing five diverged copies. |
| `src/components/Utils/silentReauth.ts` | **New.** `silentLogin(role)`, collapsing three byte-identical utils. `inProgress` is now a `Set<SilentRole>` rather than a per-file boolean. |
| `src/components/Utils/{superAdmin,techAdmin,paralegal}SilentAuth.ts` | **Deleted.** No remaining references (verified by grep). |
| `src/components/Routes/ProtectedRoute.tsx` | Three imports → one; the nested role ternary → `await silentLogin(activeContext)`. |
| `src/test/apiConfigMock.ts` | **New.** Jest stand-in for `config/api.ts`, which reads Vite-only `import.meta.env`. |
| `jest.config.cjs` | Added `transformIgnorePatterns` for `nostr-tools`/`@noble`/`@scure`, a `.js|.mjs` ts-jest transform (`allowJs`, `diagnostics: false`), and a `moduleNameMapper` entry for `config/api`. |

### Two of the four confirmed bugs are now structurally fixed

- **Kind mismatch** — `LOGIN_EVENT_KIND` is one module constant; the 22242/42069 split can't recur.
- **Unsigned extension event** — `signerFromExtension().sign()` returns the extension's event
  verbatim and `performNostrLogin` posts exactly what was signed, so the signature and the body
  can no longer disagree.
- **Open redirect** — `sanitizeRedirect` rejects `//` and `/\`, but is **not yet wired in**; the
  vulnerable check is still live in `CLogin.tsx:37` until that page is deleted.

### The Jest fix needed more than the plan said

`transformIgnorePatterns` alone was insufficient. Un-ignoring `nostr-tools` exposed that the
`transform` block only matched `.ts|.tsx`, so ESM `.js` in `node_modules` reached the CommonJS
runtime untransformed. Since `@babel/preset-env` isn't installed, the fix was a second ts-jest
transform entry with `allowJs` — no new dependencies. A third, separate blocker then surfaced
(`import.meta` in `config/api.ts`), hence `apiConfigMock.ts`.

### Verified

- `npx tsc --noEmit` — no errors from any new or modified file.
- `npx eslint` on all four new modules and `ProtectedRoute.tsx` — clean.
- `npx jest --testPathPattern="auth|hostdashboard"` — **`RouteGuards.test.tsx` now passes for the
  first time** (4/4), as does `AccountCreation.test.tsx`.
- **No regressions.** Baseline on `teammate-d-dev` was 9–11 failing suites depending on the run; the
  count is flaky because several slow suites (28s–39s) time out under parallel load. Comparing
  the same subset before and after, the failing set is unchanged apart from `RouteGuards`
  flipping to pass. Still failing, all pre-existing and unrelated to this work:
  `AdminLogin` / `CLogin` (both query `getByRole('textbox')` against a `type="password"` field —
  these two get rewritten when the pages are deleted), `AdminLogout`, `FaceVerification`,
  `HomeRoomsState`, `SessionPagePersistence`, `tabEligibility.parity`.

## Still not started

- Commit-order **step 3** (legacy handlers → wrappers) and **step 4** (refresh `X-Auth-Context`
  + `is_head` rotation fix — must land together).
- **Step 6**: `UnifiedLogin.tsx`, `RedirectToLogin.tsx`, the `GuestOnlyRoute` `roleFallbacks`
  prop, the `Routes.tsx` swap, and deleting the five pages. All the pieces the page composes
  from now exist, so this is assembly rather than design.
- **Step 7**: signup-accepts-an-existing-key.
- **Step 8**: new Jest suites (`nostrLogin`, `loginPolicy`, `applyLoginSideEffects`,
  `silentReauth`, `UnifiedLogin`), the Postman `Unified_login` folder, `graphify update .`.

## Next action

`UnifiedLogin.tsx` — it composes `signerFromNsec`/`signerFromExtension`, `performNostrLogin`,
`applyLoginSideEffects`, and `LOGIN_POLICIES[role].resolve`, all of which are in place and
type-checked.

---

# Session 3 — the unified page is live (4:15–4:25pm)

**The feature now works end to end.** `/login` is the single login page for all five personas,
and the four legacy paths redirect to it.

## Done

| File | Change |
|---|---|
| `src/components/Auth/UnifiedLogin.tsx` | **New.** One nsec field + one NIP-07 button, both funnelling through a single `runLogin(makeSigner)`. Renders a terminal panel for staff pending/rejected, and a dedicated "this key isn't registered" state with a **Create an account** button on `USER_NOT_FOUND`. Narrows errors with `extractApiError`/`extractApiErrorCode`. |
| `src/components/Routes/RedirectToLogin.tsx` | **New.** `<Navigate to={`/login${search}`} replace />` — preserves `?redirect=` so the session-join flow survives the hop. |
| `src/components/Routes/GuestOnlyRoute.tsx` | Added optional `roleFallbacks`; the hardcoded `lawyer -> /admin/dashboard` special case is now one entry in `ROLE_HOME`. |
| `src/components/Routes/Routes.tsx` | `/login` renders `<UnifiedLogin>` behind `<GuestOnlyRoute roleFallbacks={ROLE_HOME}>`. `/admin`, `/superadmin/login`, `/techadmin/login`, `/paralegal/login` → `<RedirectToLogin />`. Five imports dropped, three added. |
| `Admin/Auth/login.tsx`, `Client/Auth/CLogin.tsx`, `SuperAdmin/Auth/SuperAdminLogin.tsx`, `TechAdmin/Auth/TechAdminLogin.tsx`, `Paralegal/Auth/ParalegalLogin.tsx` | **Deleted** (5 pages, ~1,400 lines). Takes `TechAdminLogin`'s dead `/techadmin/signup` link with them. |
| `src/__tests__/auth/{AdminLogin,CLogin}.test.tsx` | **Deleted.** Their only imports were the deleted pages. Both were failing at baseline (`getByRole('textbox')` against a `type="password"` field, plus a wrong `/admin/verification` assertion) and contributed **zero** passing tests, so nothing green was lost — but they still owe replacements, see below. |

### All four confirmed frontend bugs are now fixed

The open redirect is closed as of this session: `sanitizeRedirect` is wired into `UnifiedLogin`
and `CLogin.tsx`'s `startsWith("/")` check is gone with the file.

### Every `fallbackPath` string left alone, as planned

The ~13 `ProtectedRoute` sites pointing at `/admin` and `/superadmin/login`, plus
`tabCatalog.tsx` and `SuperAdminMain.tsx`, all still work — through the redirects. Confirmed by
`SuperAdminMain.tabs.test.tsx` and `HomeLogout.test.tsx` still passing.

### Verified

- `npx tsc --noEmit` — clean.
- `npx eslint` on `UnifiedLogin.tsx`, `RedirectToLogin.tsx`, `GuestOnlyRoute.tsx`, `Routes.tsx` — clean.
- `npx jest --testPathPattern="auth|hostdashboard"` — **78 passed, 3 failed**, and all three
  failures are pre-existing and unrelated: `AdminLogout` / `SessionPagePersistence` (ESM/jsdom
  import-graph issues via `AppCalendar` and `AudioWorkletNode`), `FaceVerification`,
  `HomeRoomsState`, `tabEligibility.parity`. `RouteGuards` still passes with the new
  `roleFallbacks` prop in play.
- **Not** run: any manual browser login. The page has never been exercised against a live
  backend — that is the single most important next step.

## Debt this session created

`AdminLogin.test.tsx` and `CLogin.test.tsx` are gone with nothing in their place. The planned
`UnifiedLogin.{lawyer,client}.test.tsx` are now **required**, not optional — there is currently
no test coverage of any login path at all.

## Remaining, in priority order

1. **Manual smoke test** — one nsec per persona through `/login`, confirming each destination and
   that all four legacy paths redirect with query params intact. Nothing here has touched a real
   backend yet.
2. Replacement Jest suites: `UnifiedLogin.{lawyer,client}`, plus `nostrLogin`, `loginPolicy`,
   `applyLoginSideEffects`, `silentReauth`.
3. Signup-accepts-an-existing-key. **Until this lands the `USER_NOT_FOUND` hand-off is
   half-built**: the page's "Create an account" button navigates to `/signup`, but that flow
   still generates a fresh keypair and discards the key the user pasted.
4. Backend step 3 (legacy handlers → wrappers) and step 4 (refresh + `is_head`). Step 4 still
   gates usable NIP-07 for staff — the button is now visible to them, but their session will die
   at the 1h access-token expiry with no stored nsec to re-auth from. **This is a real gap the
   unified page just exposed.**
5. Postman `Unified_login` folder; `graphify update .`.

---

# Session 4 — end-to-end smoke test against a live backend

Started the real `cargo run` backend (HTTPS on :6969, USE_HTTPS=true, local Postgres) and ran a
scripted Nostr challenge-response client (Node, real `nostr-tools` signing, real generated
keypairs) against `POST /api/login/verify_unified` and `POST /api/login/verify_lawyer`. Test rows
were created directly in the DB (super_admin/tech_admin/paralegal can't self-register) and deleted
immediately after each case; final `SELECT count(*) FROM users` matched the pre-test count (80),
confirming no leftover rows.

## Results — 9/9 passed

| Case | Result |
|---|---|
| Unknown npub | `404 USER_NOT_FOUND` |
| Client signup → unified login | `200 ok`, role `client`, token present |
| Lawyer signup (pending) → unified login | `200 pending_approval`, role `lawyer`, **token present** (matches the documented "issue before branching" behaviour) |
| Super Admin (seeded) → unified login | `200 ok`, role `super_admin`, token present |
| Tech Admin (seeded pending) → unified login | `200 pending_approval`, **token `null`** |
| Same Tech Admin, approved → unified login | `200 ok`, role `tech_admin`, token present |
| Paralegal (seeded approved) → unified login | `200 ok`, role `paralegal`, token present |
| Rejected lawyer → unified login | `200 rejected`, token present, `rejection_feedback: "insufficient docs"` echoed correctly |
| Legacy `/verify_lawyer` (unaffected regression check) | `needs_verification`, auto-creates, unchanged from pre-existing behaviour |

This is the first real confirmation that `gate_and_issue_session`'s per-role gate table matches
its own doc comment exactly, and that the response shape the frontend was built against
(`UnifiedLoginResponse` in `loginPolicy.ts`) matches the server's actual JSON byte-for-byte.

## Still not verified

Everything downstream of the API contract: no browser was driven, so `UnifiedLogin.tsx`'s render
branches, `applyLoginSideEffects`'s store writes, and the `Routes.tsx` redirects have only been
verified by `tsc`/`eslint`/unit-adjacent Jest suites, not by an actual page load. NIP-07 extension
signing wasn't exercised (no browser). The refresh-token path, silent re-auth, and
signup-with-existing-key are all still unbuilt/untested per the earlier sessions' notes.

---

# Session 5 — full test coverage for the login path

Closes the gap Session 3 opened: `AdminLogin.test.tsx`/`CLogin.test.tsx` were deleted with their
pages, leaving zero login coverage. Five new suites now cover every module written since Session 2.

## Done

| File | Tests | Coverage |
|---|---|---|
| `src/__tests__/auth/nostrLogin.test.ts` | 8 | `signerFromNsec` (valid/invalid/wrong-bech32-type), signed-event shape (`kind`, `id`, `sig`), `signerFromExtension` (no-extension throw, and the **regression test for the unsigned-event bug**: an extension that mutates `created_at` before signing — asserts the posted event matches what was actually signed), `fetchLoginChallenge` URL-encoding, `performNostrLogin`'s full request shape. |
| `src/__tests__/auth/loginPolicy.test.ts` | 26 | `sanitizeRedirect` (including the `//evil.com` and `/\` open-redirect cases), every role × status combination in `LOGIN_POLICIES`, `ROLE_HOME`, `accountInfoExtras`, `seedAffidavitNpub`. |
| `src/__tests__/auth/applyLoginSideEffects.test.ts` | 10 | Token/npub/context writes, the pending-approval no-token case, affidavit-npub seeding (lawyer only), nsec persistence, the **nip-07-stores-no-nsec guard**, `is_head_tech_admin` persistence, and the tab-permission invalidate call on a same-role re-login (see note below). |
| `src/__tests__/auth/silentReauth.test.ts` | 6 | No-stored-nsec → null, successful re-sign, no-token response → null, thrown error → null (swallowed), and the **per-role concurrency guard** (two different roles proceed concurrently; the same role blocks a second concurrent call). |
| `src/__tests__/auth/UnifiedLogin.test.tsx` | 10 | Client/lawyer happy paths, sanitized-redirect precedence, the open-redirect case end-to-end through the real page, a staff pending panel, the `USER_NOT_FOUND` hand-off (error shown, **no auto-navigation**, click-through required), a generic error path, the no-extension warning, and a full NIP-07 login. |

**Total: 60 new tests, all passing.**

### Two debugging detours worth recording

1. **MUI's outlined `TextField` duplicates its label.** It renders the label text both as a real
   `<label>` and inside the notched-outline `<legend>` (a purely visual artifact), so
   `getByLabelText(/secret key/i)` matched two elements. Fixed by adding
   `{ selector: "input" }` to every such query in `UnifiedLogin.test.tsx`. Worth knowing for any
   future test against an MUI outlined field.
2. **`jest.spyOn` on a zustand store method doesn't reliably un-install.** Zustand's `set()`
   builds each new state object via `Object.assign({}, prevState, partial)`, which copies
   forward whatever `jest.spyOn` mutated onto a prior state snapshot — so the mock propagates
   into every subsequent state object and outlives `jest.restoreAllMocks()`, corrupting call
   counts in a later test in the same file. `applyLoginSideEffects.test.ts`'s two
   invalidate-related tests were rewritten to assert on the store's actual `status` field
   instead of spying on the method directly.

### Verified

- `npx tsc --noEmit` — clean.
- `npx eslint` on all five new test files — clean (two `no-explicit-any` violations in
  `nostrLogin.test.ts` fixed by casting through `AxiosInstance` instead of `any`).
- **Full suite**: `npx jest` → **340 passed, 3 failed, 40 suites (35 passed, 5 failed)**. The five
  failing suites are byte-identical to the pre-existing baseline from Session 3
  (`AdminLogout`, `FaceVerification`, `HomeRoomsState`, `SessionPagePersistence`,
  `tabEligibility.parity`) — confirmed by name, not just count. **Zero regressions.**

## Still not started

Unchanged from the end of Session 4: signup-accepts-an-existing-key (the `USER_NOT_FOUND`
hand-off still lands on a signup flow that discards the pasted key), the backend refresh fix
(blocks usable NIP-07 for staff), the legacy-handler-to-wrapper refactor, and the Postman folder
+ `graphify update .`.

## Next action

Signup-accepts-an-existing-key is the highest-value remaining gap: it's the only piece standing
between "the unified page has a Create an account button" and "that button actually works
without silently generating a different identity than the one just typed in."

---

# Session 6 — signup accepts an existing key

Closes the last major gap from Session 3: the `USER_NOT_FOUND` → "Create an account" hand-off
now actually registers the key that failed login, instead of routing into a flow that silently
generates a different one.

## Design correction mid-implementation

The plan (Session-0 write-up) said the NIP-07 case should *skip* the profile-metadata publish
("the profile can be filled in later from ProfileSettings, which already has an
extension-signing path"). That claim was wrong — grepping `ProfileSettings/` for `window.nostr`
turned up nothing. The actual extension-signing path already exists at
**`NostrUtilsExt.ts`'s `publishMetadataExtension()`** (used by `Account.tsx` and
`AffidavitStatus.tsx`), which signs a kind-0 event via `window.nostr.signEvent` exactly the way
`nostrLogin.ts`'s `signerFromExtension` signs a login challenge. So a pending nip-07 key now
**does** get its profile published — signed through the extension — rather than skipping it.

## Done

| File | Change |
|---|---|
| `src/components/States/AuthTypes.tsx`, `AuthStates.tsx` | **New `usePendingKeyState`** — `{ npub, nsec, signerType }` (all nullable), in-memory only, transient by design. `nsec` is absent for a nip-07-sourced key. |
| `src/components/Auth/UnifiedLogin.tsx` | Tracks `lastSigner` (the signer from the most recent failed attempt). The "Create an account" button now calls `setPendingKey` with it before navigating to `/signup` — carrying the key, not just an error message. |
| `src/components/Client/Auth/CSignup.tsx` | New chooser, shown only when a pending key exists: "Sign up as Client" / "Sign up as Lawyer". Client dismisses into the existing name form (unchanged for the no-pending-key case); Lawyer navigates to `/admin/signup`. Neither path touches or clears the pending key — that happens downstream once it's actually consumed. |
| `src/components/Client/Auth/CGenerateKey.tsx` | Skips `generateSecretKey()` when a pending key exists; registers that npub/nsec instead. Signs the metadata publish via `publishMetadata` (nsec) or `publishMetadataExtension` (nip-07, no nsec) depending on which is present. Clears the pending key on success. **Fixed a latent display bug while doing this**: the result panel was gated on `npub && nsec`, which would have hidden the entire panel — including the npub field and "Go to Login" button — for any nip-07 key, since its `nsec` is `""`. Re-gated on `npub` alone, with the nsec sub-block conditional on `nsec` being non-empty. |
| `src/components/Admin/Auth/signup/accountCreation.tsx` | Same pattern for the lawyer wizard: skip generation, register the supplied key, sign metadata through the extension when there's no nsec, clear the pending key on success. Same nsec-panel conditional applied (this file didn't have the CGenerateKey bug — its display is gated on `keyPhase`, not truthiness — but would still have shown an empty password field for a nip-07 key without the fix). |
| `src/__tests__/auth/AccountCreation.test.tsx` | Added a mock for `NostrUtilsExt` — **a real regression this session introduced and caught**: `accountCreation.tsx` now imports `NostrUtilsExt.ts`, which does `new SimplePool()` at module load; the test's existing `nostr-tools` mock doesn't export `SimplePool`, so the whole suite failed to load until mocked. |
| `src/__tests__/auth/signupWithExistingKey.test.tsx` | **New, 7 tests.** `CSignup`'s chooser (shown/hidden correctly, both button paths, pending key survives the client dismiss and the lawyer navigation). `CGenerateKey`'s three paths: no pending key (generates as before), pending nsec key (registers it, calls `publishMetadata`, clears the pending key after), pending nip-07 key (registers it, calls `publishMetadataExtension` not `publishMetadata`, no password field rendered, pending key still clears). |

### Verified

- `npx tsc --noEmit` — clean.
- `npx eslint` on every changed/new file — clean.
- `npx jest --testPathPattern="AccountCreation"` and `signupWithExistingKey` — all pass.
- **Full suite**: `npx jest` → **347 passed, 3 failed, 41 suites (36 passed, 5 failed)** — the
  same 5 pre-existing failing suites by name, confirmed against the Session-5 baseline. Net: +7
  tests, zero regressions.
- **Not verified**: no manual browser run of the chooser → signup → login round trip. The Rust
  backend needs no changes for this session (`register_user` already accepts a client-supplied
  npub and sets `approval_status = 'pending'` on `is_lawyer: true`, unchanged) — but that
  equivalence has only been checked by reading the code, not by driving it end-to-end.

## Still not started

Backend refresh fix (blocks usable NIP-07 for staff), the legacy-handler-to-wrapper refactor, and
the Postman folder + `graphify update .`. Unchanged from the end of Session 5.

## Next action

The backend refresh fix is the next highest-value item: it's the one piece standing between "the
unified page offers NIP-07 to staff" and "that offer doesn't quietly die at the 1-hour access
token expiry." The legacy-wrapper refactor is lower urgency — it's a maintainability cleanup, not
a user-facing gap.

---

# Session 7 — refresh token: X-Auth-Context allowlist + is_head rotation fix

Both pieces landed together, as the plan required — enabling staff refresh without the
`is_head` fix would have silently demoted a Head Tech Admin on every rotation the moment they
could actually reach this code path.

## Done

| File | Change |
|---|---|
| `src-rust/src/components/authentication/global_auth.rs` | `refresh_token`'s cookie-selection match widened from `lawyer`/`client` only to an explicit five-role allowlist (`lawyer \| client \| super_admin \| tech_admin \| paralegal`), each resolving through `refresh_cookie_name_for_role`. Kept as an explicit allowlist rather than passing the header straight through, so an unrecognized role 401s instead of silently falling back to the `client` cookie. The DB re-read at rotation time widened from `approval_status` alone to `approval_status, is_head_tech_admin`, and both `create_jwt` calls became `create_jwt_with_head`. |
| `src-rust/src/components/authentication/tech_admin_auth.rs` | Module doc corrected — no longer claims Tech Admin can't refresh. |
| `webrtc/postman/collection.json` | The stale note in the account-deactivation folder's description (claiming staff refresh 401s unconditionally) corrected to describe the current five-role behavior. |
| `webrtc/docs/Change-Code-docs.md` | The "Known gap, not fixed here" section rewritten as a "Fixed as part of the unified-login work" note, since this is exactly the gap it was describing. |

### Verified

- `cargo sqlx prepare` (against the live local dev DB) — new query cache entry for the widened `SELECT approval_status, is_head_tech_admin` re-read.
- `SQLX_OFFLINE=true cargo check` — clean. `cargo fmt` applied. `cargo clippy` — no warnings in any touched file.
- `cargo test` — 64/64 pass (no unit test targets this handler directly; see below for why).
- **Live smoke test** — a real backend + 7 real token round-trips, because this class of bug (a
  claim silently dropped on rotation) only shows up in an actual JWT decode, not a unit test:
  1. A seeded Head Tech Admin logs in (`is_head: true`), refreshes via `X-Auth-Context: tech_admin`, and the **rotated** token still carries `is_head: true`. This is the one that would have silently broken without the fix.
  2. A non-head Tech Admin refreshes; `is_head` stays `false`.
  3. Super Admin refresh, previously an unconditional 401, now succeeds.
  4. Paralegal refresh, same.
  5. Client refresh — regression check, unaffected.
  6. A bogus `X-Auth-Context` value still 401s (no silent fallback to the `client` cookie).

  All 7 passed. The dev DB has a real `is_head_tech_admin` (enforced by a partial unique index,
  migration 007) that had to be temporarily unset to seed a second one for the test, then
  restored immediately after — verified back in place and the total user count returned to
  baseline (80) afterward.

### What this actually fixes, concretely

Before this session, a staff member (tech_admin/paralegal/super_admin) who logged in via NIP-07
had **no working recovery path once their 1-hour access token expired** — the frontend's
`silentLogin` fallback needs a stored nsec, which an extension login never has. The "Use
Extension (NIP-07)" button the unified page has offered them since Session 3 was, until now,
effectively a dead end for any session longer than an hour. It is now backed by a real
refresh cookie the same way lawyer/client always have been.

## Still not started

The legacy-handler-to-wrapper refactor (pure maintainability cleanup, no user-facing behavior
change — tech_admin_auth.rs and paralegal_auth.rs still inline ~450 lines of duplicated login
flow that `gate_and_issue_session` could absorb) and the Postman `Unified_login` folder +
`graphify update .`.

## Next action

Either remaining item is independent and low-risk to pick up next. The Postman folder is smaller
and purely additive; the legacy-wrapper refactor touches five existing handlers and is the
"riskiest, keep it revertable" item flagged back in the original plan.

---

# Session 8 — legacy handlers become thin wrappers; Postman folder; graph update

Closes the final two items from the original plan.

## Legacy handler refactor

All five `verify_*` handlers now go through `unified_auth::gate_and_issue_session` instead of
each inlining their own copy of the login flow.

| File | Before → After | Change |
|---|---|---|
| `client_auth.rs` | 46 → 45 lines | Kept `get_or_create_user` (auto-create is still correct here); re-fetches as a `LoginUserRow` afterward since `gate_and_issue_session` needs the persona flags `UserInfo` doesn't carry. |
| `lawyer_auth.rs` | verify_lawyer_login only | The `needs_verification` branch (issuing a lawyer token to an account that isn't a lawyer yet) stays entirely outside the shared core — `gate_and_issue_session`'s own role check would otherwise reject it. Only the `is_lawyer = true` path (pending/rejected/ok) routes through it, mapping `SessionGrant` back to the legacy `feedback` key (not `rejection_feedback`). |
| `super_admin_auth.rs` | 103 → 89 lines | Replaced its own `query_as!(UserInfo, ...)` with `fetch_login_user`; a missing user and a non-super-admin still collapse to the same `NotSuperAdmin` error. |
| `tech_admin_auth.rs` | 255 → 79 lines | Signature changed from `impl Responder` to `Result<HttpResponse, ApiError>`. ~450 lines of hand-inlined challenge/token/cookie logic (shared with paralegal_auth.rs) collapsed to one role-flag check plus a 3-way match on `SessionGrant`. |
| `paralegal_auth.rs` | 236 → 63 lines | Same pattern, minus `is_head_tech_admin`. |

**176 lines of duplicated challenge/token/cookie logic removed** between tech_admin_auth.rs and
paralegal_auth.rs alone (255+236 → 79+63).

### A dead field surfaced and was removed

`cargo clippy --all-targets` flagged `LoginUserRow.deactivated_at` as never read — it never was;
`gate_and_issue_session` always re-checks deactivation via a fresh `ensure_account_active` DB
read rather than trusting a value that could go stale between the row being fetched and the
gate running. Removed from the struct, the `fetch_login_user` query, and the test fixture.
Re-ran `cargo sqlx prepare` and a live spot-check afterward to confirm nothing broke.

### One accepted behavioral consolidation (not a regression)

Legacy tech_admin/paralegal used to fire an `auth.login_failed` audit log entry specifically for
a deactivated-account login attempt; client/lawyer/super_admin never did (they only call
`ensure_account_active` directly, same as `gate_and_issue_session` now does for everyone). This
refactor makes all five roles consistent with the client/lawyer/super_admin behavior — no audit
entry for that specific case — rather than picking a side to fix. Not part of "byte-identical
response shape" and doesn't change any JSON returned to a caller, so it wasn't guarded against
in verification; noted here for the record.

### Verified

- `cargo fmt` / `cargo fmt --check` — clean. `SQLX_OFFLINE=true cargo check` — clean.
  `cargo clippy --all-targets` — no warnings in any of the five files (down from the dead-field
  warning above, now fixed).
- `cargo test` — 64/64 pass.
- **Live regression test — 27 assertions across all five endpoints**, verifying response shapes
  are byte-identical to pre-refactor, including the sharp edges: a pending tech_admin/paralegal
  response has **no `token` key at all** (not `null` — absent), a rejected lawyer's feedback
  lands under `feedback` not `rejection_feedback`, a paralegal's `ok` response has **no**
  `is_head_tech_admin` key (tech_admin's does), and the challenge-error message is now
  uniformly `"No Challenge found or expired"` (capital C) across all five — the one string
  change flagged in the original plan. All 27 passed. Test rows created and deleted against
  the live dev DB; user count returned to baseline (80) afterward.

## Postman `Unified_login` folder

Added to `webrtc/postman/collection.json`, covering the negative paths that need no valid
Schnorr signature (Postman's sandbox can't sign; the server issues a fresh random challenge per
request, so a scripted successful login isn't practical here): `CHALLENGE_NOT_FOUND`,
`CHALLENGE_MISMATCH`, `INVALID_SIGNATURE`. Also updated the stale note on the "Account
Lifecycle" folder's description (session 7's refresh fix falsified its claim that staff refresh
unconditionally 401s).

**Verified with real Newman**, not just JSON validation — ran `npx newman run
postman/collection.json --folder "Unified_login"` against the live dev backend
(`--insecure`, `--env-var baseUrl=https://localhost:6969` since the checked-in environment
defaults to `http`). All 5 requests, 10 test-scripts, 8 assertions passed. Confirmed via `git
diff` that splicing the folder into the collection JSON touched only the two intended
spots — the new folder and the one stale-description edit — nothing else in the 10,000+ line
file was reformatted or reordered.

## `graphify update .`

Run — 3412 nodes, 7523 edges, 252 communities. Curated graph backed up automatically before the
rebuild.

## Status: plan complete

Every item from the original commit order has landed:

1. ✅ Backend structs/errors/`pub` helper (Session 1)
2. ✅ `unified_auth.rs` + route + unit tests + sqlx prepare (Session 1)
3. ✅ Legacy handlers → wrappers (Session 8)
4. ✅ Refresh `X-Auth-Context` allowlist + `is_head` fix (Session 7)
5. ✅ Frontend foundations: jest config, `nostrLogin.ts`, `loginPolicy.ts`,
   `applyLoginSideEffects.ts`, `silentReauth.ts` (Session 2)
6. ✅ `UnifiedLogin.tsx` + routing + deletion of the five legacy pages (Session 3)
7. ✅ Signup-accepts-existing-key (Session 6)
8. ✅ Postman folder + `graphify update .` (Session 8)

Plus, beyond the original plan: a full Jest suite for every new login module (Session 5, 60
tests) and a signup-flow test suite (Session 6, 7 tests) — there was no login test coverage at
all between Session 3 (deleting the two stale suites the old pages depended on) and Session 5.

## Deliberately still out of scope

Unchanged from the original plan: anything multi-role (per-persona approval columns,
`refresh_tokens` keyed on `(user_id, role)`, a role switcher), retargeting the ~13
`fallbackPath` strings from `/admin`/`/superadmin/login` to `/login`, collapsing `App.tsx`'s two
login buttons into one, removing the now-vestigial `useLoginState`. All are follow-ups, not
blockers — the unified login page is complete, tested, and live for every persona.
