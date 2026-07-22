# UI/UX Rework — Progress Log

**Branch**: `UI/UX-Rework`
**As of**: 2026-07-21
**Full plan**: see `steady-baking-marble.md` (implementation plan) for the complete audit, roadmap, and rationale behind every decision below. This document is the running status/session log; the plan file is the source of truth for scope and reasoning.

---

## 1. Backend: AWS dependency breakage — ✅ Done, committed

**Commit**: `788f0e6` — "Removed unused AWS packages and functions linked to it, and laid groundwork for UI/UX Rework"

The user had removed AWS-related crates from `webrtc/src-rust/Cargo.toml`, which broke the build (`aws_config`/`aws_sdk_s3`/`geohash`/`maxminddb` unresolved). Investigation found:

- **AWS S3 upload/download/geocode functionality is genuinely live**, not vestigial — `POST /api/upload`, `/api/pro_bono_upload`, `/api/get_document`, `/api/geocode` all have real frontend callers; `presign_document_key` is used internally by the screening worker.
- Two upload endpoints (`get_selfie_upload_url`, `get_affidavit_upload_url`) were genuinely dead — deleted along with their routes.
- `maxminddb`, `actix-multipart`, `aws-sdk-location`, `erased-serde` were confirmed unused — not restored.
- Fixed dependency versions: pinned `aws-config`/`aws-sdk-s3`/`geohash` to the versions previously resolved in the committed `Cargo.lock`, compatible with the repo's pinned `rustc 1.92.0` toolchain (a naive `cargo add` had pulled newer versions requiring `rustc 1.94.1`, which isn't installed).
- Separately, a missing `mls-wasm-pkg` build artifact (gitignored, built via `wasm-pack`) was rebuilt via `npx wasm-pack build mls-wasm --target web --out-dir ../src/mls-wasm-pkg --release` to unblock the dev server.

**Verification**: `cargo build` clean under the pinned toolchain (user-confirmed); app ran successfully with the restored AWS functionality.

---

## 2. Frontend audit: Bootstrap vs MUI, page/view map, dead code — ✅ Done (planning)

A full framework audit was conducted (Explore agents, file:line evidence for every claim):

- **Both Bootstrap and MUI are actively mixed**, not legacy remnants — global `bootstrap.min.css` import in `main.tsx` sits alongside an MUI `ThemeProvider`. MUI is dominant (46 files); `react-bootstrap` is a shrinking layer (originally 8 files, revised to 6 live + 2 dead — see below).
- **Page/view categories mapped** to routes: Landing Page, 4 separate Login flows (client/lawyer/super admin/tech admin), Client View, Lawyer View, Super Admin View, Tech Admin View (decided: fold into Super Admin as permission-gated tabs, not its own stage), Conference Room.
- **Theme groundwork checked**: a real, deliberate MUI theme existed (parchment/brown/teal palette, Cormorant Garamond/Libre Franklin fonts, 5-step shadow scale) but lived entirely inline in `main.tsx` with no shared `theme.ts` file — and the landing page (`App.tsx`) ignored it completely, using its own separate navy/slate palette, with a *third* independent color system in `App.css` (`.c-home-shell`).

Full details, the 7-stage redesign roadmap (Landing → Client Login → Super Admin Login → Client View → Lawyer View → Super Admin+Tech Admin → Conference Room), and per-stage file lists are in the plan file.

---

## 3. Frontend dead-code purge — ✅ Done, committed

**Commit**: `155fde0` — "refactor(frontend): remove dead components, hooks, and orphaned CSS"

10 files confirmed to have zero live imports/references anywhere in `src/` (verified via two independent grep passes — scoped to `src/`, then the whole repo including tests/configs) were deleted:

| File | Why it was dead |
|---|---|
| `Video/VideoConference2.tsx` | Only a comment reference; contained a hardcoded Nostr private key (dev leftover) |
| `Chat/AiChat.tsx` | Superseded by `Chat/Chat.tsx` |
| `Utils/AlertModal.tsx` | Never wired into the actual `AlertContext` alert system |
| `Utils/GlobalUtils.ts` | Its `getCookie` helper duplicated elsewhere |
| `Client/Calendar/SidebarInfo.tsx` (+ its CSS module) | Zero imports |
| `Admin/Auth/testgenerate.tsx` | Zero imports; superseded by the real `CGenerateKey.tsx` |
| `components/css/SessionPage.css` | Zero references |
| `Admin/Auth/signup/AffidavitScreening.module.css` | Zero references |
| `Client/Lawyers/Lawyers.module.css` | Zero references |

**Note**: `Admin/VideoConference.tsx` was originally flagged as a dead pre-refactor predecessor too, but was pulled out of the batch before commit per user judgment call ("might still be used") and restored from `HEAD`. It remains in the codebase, unresolved, pending further verification if ever revisited.

A full backup of the original 10 deleted files (paths preserved) was made **outside the git repo** at `/path/to/Orticio_DEV/MIL-Online-2-deleted-files-backup/2026-07-21/`, per explicit request to have a restore path without touching git history (no tags/branches were created for this — a plain filesystem copy was used instead, since even an unpublished git tag was flagged as an unwanted git-side-effect).

**Verification**: `tsc --noEmit` clean (local `./node_modules/.bin/tsc`, not `npx`, per instruction), manually smoke-tested in the running app by the user, confirmed working before commit.

---

## 4. Dark mode (logged-in users only) — 🔶 In progress, uncommitted

### Feasibility research (done first, before implementation)

Two separate research passes were run before writing any code:

1. **Per-host theme personalization** (different law firms/orgs, different branding) — found the app is single-tenant with no multi-tenancy concept anywhere (no org/firm/tenant table, no subdomain routing). Concluded: a `buildTheme(config)` factory is a moderate lift, but true per-host visual consistency is blocked by ~207 hardcoded hex-color literals across 12 files (162 alone in `Client/Calendar/OnchainPaymentModal.tsx`) that bypass `theme.palette.*` entirely.
2. **Dark mode specifically** — found scoping to logged-in-only is nearly free (nested `ThemeProvider` inside `ProtectedRoute.tsx`, landing page untouched), but the same 207-hex-literal problem is the real blocker for making it look correct everywhere. Net delay estimated at ~half a day to a day for the toggle mechanism itself, with the hex-literal cleanup riding along on redesign work the roadmap already has to do per-stage — not a separate large cost, **provided** it's threaded through each stage rather than done as a big-bang pass.

**Decision**: in scope, added as a cross-cutting requirement (like the Bootstrap-removal one) rather than its own roadmap stage.

### Implementation — Skeleton (commit `8a9b614`)

- **`src/theme.ts`** (new) — extracted the previously-inline `main.tsx` theme into a `buildTheme(mode: 'light' | 'dark')` factory, exporting `lightTheme` (byte-identical values to what was in `main.tsx` before — zero visual change to any existing page) and `darkTheme` (inverted surfaces, adjusted shadow/border rgba values for dark backgrounds, first-pass contrast adjustments on primary/success/warning/error/info — flagged as needing a real design/contrast pass later, not final polish).
- **`src/components/States/ThemeState.tsx`** (new) — a Zustand store (`mode`, `toggleMode`, `setMode`) using the `persist` middleware to save the preference to `localStorage` (`autodrafter-theme-mode` key) — the first store in the app to use `persist`. Confirmed to hold only a plain `'light'|'dark'` string, nothing sensitive.
- **`main.tsx`** — reduced from 243 lines to 26; now just imports `lightTheme` and renders the app. No behavior change for the top-level (light) theme.
- **`Routes/ProtectedRoute.tsx`** — nests a `<ThemeProvider theme={mode === 'dark' ? darkTheme : lightTheme}>` around `children`, reading from the store. This is the single component every authenticated route already passes through (verified: no shared "authenticated layout" component exists in the router, so this was the only existing choke point without a bigger router restructure).

**Verification before commit**: full diff shown and explained; `tsc --noEmit` clean via the local binary; a security read-through confirmed the auth-check logic (`verify_bearer` call, silent re-auth, redirect) was completely untouched — only additive lines were added, no new network calls or attack surface.

### Known architectural debt, deliberately deferred

Putting the `ThemeProvider` inside `ProtectedRoute.tsx` mixes an auth-guard's concern with a theming concern. Two cleaner alternatives were identified and **explicitly deferred** (not blocking current work, but tracked for a later cleanup pass):
1. Extract into a small dedicated `AuthenticatedThemeProvider.tsx` that `ProtectedRoute` delegates to.
2. Restructure `Routes.tsx` to use a real shared layout route (React Router layout-route + `<Outlet/>` pattern) and move the provider there — the structurally "correct" fix, but a bigger router change than warranted right now.

### Toggle UI — attempt 1 rejected, attempt 2 implemented

- **First attempt**: a fixed-position `Fab` button rendered directly inside `ProtectedRoute.tsx`. **Rejected by user** — an auth guard shouldn't render visible UI chrome, and a fixed bottom-right button risked colliding with real controls on `SessionPage` (video/chat/editor). Fully reverted; confirmed via `git diff` that `ProtectedRoute.tsx` matched the already-committed version exactly after the revert.
- **Second attempt (current)**: a plain `FormControlLabel` + `Switch`, clearly commented as `TEMPORARY`, added to `ProfileSettings/components/Account.tsx` — a low-risk, single-file location that doesn't touch route-guard logic. `tsc --noEmit` clean.

### Bugs found during manual testing (all uncommitted, fixes applied, awaiting re-test)

**Bug 1 — page background didn't change, only cards did.**
Root cause: `CssBaseline` (which sets the real `<html>`/`<body>` background/text color from `theme.palette.background.default`/`text.primary`) was only mounted once, in `main.tsx`, under the **outer light theme**. The nested `ThemeProvider` in `ProtectedRoute.tsx` correctly re-themed MUI components (`Card`/`Paper` read `background.paper` from whichever theme context they're in) but never told the actual page background to update.
**Fix**: added a second `<CssBaseline />` inside the nested `ThemeProvider` in `ProtectedRoute.tsx`.

**Bug 2 — after fixing Bug 1, `ProfileSettings/Profile.tsx` still didn't show a dark background.**
Root cause: `Profile.tsx:85` had `<Box sx={{ minHeight: "100vh", bgcolor: "grey.50", ... }}>` — `grey.50` is a **static MUI color token** (fixed light gray), not `theme.palette.background.default`, so it never responds to `mode`. This full-viewport opaque box sat directly on top of the now-correctly-themed `<body>`, masking Bug 1's fix.
**Fix**: changed `bgcolor: "grey.50"` → `bgcolor: "background.default"`.

**Bug 3 — found on the Home page, NOT fixed, deliberately deferred.**
`Client/Home.tsx:161` applies a raw CSS class, `c-home-shell` (defined in `App.css:8-22`), to its full-viewport wrapper — a completely separate, hardcoded plain-CSS color system (custom properties, hex values, two radial gradients) with **no connection to the MUI theme at all**. This is the same "third independent color system" flagged in the original framework audit. No `ThemeProvider` can ever affect it.
**Decision**: leave as-is. This is real Stage 1 (Landing Page, since `App.tsx` shares `App.css`) / Stage 4 (Client View, `Home.tsx`) redesign work — a scheduled-stage fix, not a skeleton-phase patch. The dark-mode mechanism should be verified via the Profile page (once Bug 2's fix is confirmed working), not the Home page.

**Status as of this document**: Bugs 1 and 2's fixes are written and typecheck clean, but not yet re-tested by the user in the running app, and nothing in this section is committed yet.

---

## 5. Roadmap stages 1–7 (Landing Page → Conference Room) — ⏳ Not started

Per the plan's standing rule: **no implementation starts until the first design-context drop (markdown + reference images for the Landing Page) arrives.** Nothing in this range has been touched. Full stage-by-stage file lists and the cross-cutting requirements (Bootstrap removal, hex-literal → `theme.palette.*` cleanup) are in the plan file.

---

## 6. Working agreements established this session (apply going forward)

- **No `Co-Authored-By: Claude` (or any Anthropic/Claude attribution) in any commit** — explicit, standing instruction, saved to memory.
- **Show the full diff/new-file contents and explain them before proceeding to the next change or committing** — don't assert changes are correct; verify (typecheck, re-grep, security read-through) and show the actual output, not just a claim. Saved to memory.
- Local-only, repo-scoped tooling (e.g. a custom Claude Code skill) should go through `.git/info/exclude`, not `.gitignore` — the former is never committed/pushed, the latter is a tracked file whose edits would themselves be visible to others.

---

## Known pre-existing frontend TypeScript errors (NOT introduced by this work)

Surfaced while type-checking Stage 1. **Important process note:** the repo's root `tsconfig.json` has `"files": []` + project references, so a bare `tsc --noEmit` type-checks **nothing** (a false pass — this is what the plan's original verification step mistakenly used). The correct command is `./node_modules/.bin/tsc -b` or `./node_modules/.bin/tsc -p tsconfig.app.json --noEmit`. Running it correctly reveals **11 pre-existing errors** across 5 files, all confirmed `git diff --quiet HEAD` = unchanged from HEAD (i.e. present before this branch's work, not caused by it). tsc is not run in CI (per CLAUDE.md), which is why they went unnoticed.

Three root causes:

1. **`window.nostr` not typed (8 errors)** — `src/components/Admin/Auth/login.tsx` (99, 105, 108), `src/components/Client/Auth/CLogin.tsx` (75, 81, 84), `src/components/Utils/NostrUtilsExt.ts` (221, 242, 260). The NIP-07 Nostr browser-extension global (`window.nostr`) is used but never declared. Fix: a `declare global { interface Window { nostr?: {...} } }` augmentation.
2. **Role union missing `tech_admin` (2 errors)** — `src/components/States/AuthStates.tsx:110` and `src/components/TechAdmin/Auth/TechAdminLogin.tsx:80`. `setAuthContext`/`authContext` are typed `"client" | "lawyer" | "super_admin" | null` but `"tech_admin"` is a real role passed at runtime. Fix: add `"tech_admin"` to the `TokenType.authContext` union in `AuthTypes.tsx`.

**Scope decision:** these are out of scope for the UI/UX rework (unrelated to Bootstrap→MUI / theming) and are left as-is for now. They're small, safe fixes worth folding into the Stage-6 Tech Admin work (the role-union one) and a quick types pass (the `window.nostr` one) — or a standalone "fix pre-existing frontend TS errors" chore. Tracked here so they're not mistaken for regressions from this branch.

**Verification going forward:** Stage 1's own files (`App.tsx`, `theme.ts`, `CounselCarousel.tsx`, `main.tsx`) type-check with **zero** errors under `tsc -p tsconfig.app.json`; the only remaining errors are the 11 pre-existing ones above.

## Quick status table

| Item | Status | Commit |
|---|---|---|
| AWS backend dependency fix | ✅ Done | `788f0e6` |
| Frontend framework/dead-code audit (planning) | ✅ Done | — (plan file) |
| Frontend dead-code purge (10 files) | ✅ Done | `155fde0` |
| Dark-mode skeleton (theme.ts, ThemeState, ProtectedRoute wiring) | ✅ Done | `8a9b614` |
| Dark-mode test toggle (Account.tsx) | 🔶 Implemented, uncommitted | — |
| CssBaseline background bug fix | 🔶 Implemented, uncommitted | — |
| Profile.tsx `grey.50` bug fix | 🔶 Implemented, uncommitted | — |
| Home.tsx / `.c-home-shell` background bug | 🟡 Found, deliberately deferred to Stage 1/4 | — |
| Stage 1 — Landing Page | ⏳ Blocked on design drop | — |
| Stage 2 — Login (client) | ⏳ Blocked on design drop | — |
| Stage 3 — Super Admin Login | ⏳ Blocked | — |
| Stage 4 — Client View | ⏳ Blocked | — |
| Stage 5 — Lawyer View | ⏳ Blocked | — |
| Stage 6 — Super Admin + Tech Admin merge | ⏳ Blocked | — |
| Stage 7 — Conference Room | ⏳ Blocked | — |
