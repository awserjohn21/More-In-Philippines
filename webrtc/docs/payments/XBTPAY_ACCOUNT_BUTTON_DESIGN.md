# "Create my XBTPay account" button: design

Status: approved by dev7 2026-11-25; built (uncommitted). Mockup (screenshots of the real app):
https://claude.ai/artifact/DWY7C2n5QBEDXcVVkpE226

## Why

A new lawyer can only take XBTPay payments once they have an account on the platform's XBTPay
server, a store, and a small API key saved in Profile → Wallet. Today the operator makes the
account by hand. For the Friday 2026-11-27 demo, and for onboarding later, the lawyer should be
able to make their own XBTPay account from the Wallet tab with one button, then set their own
password in XBTPay. MoreInLaw must never know that password.

## Goals

- An approved lawyer types an email and presses **Create my XBTPay account**; an XBTPay user is
  made for that email, with no password.
- The lawyer gets XBTPay's invitation link to set their password: by email in production, on
  screen once for the demo (node-1's XBTPay has no email).
- MoreInLaw remembers that the lawyer made an account (one per lawyer), so later visits show
  "Your XBTPay login is …" and the setup steps instead of the button.
- Works the same on the website and in the phone app (`/app/`).

## Non-goals

- Making the store, adding the wallet key, connecting Lightning or making the API key. The
  lawyer still does those in XBTPay and pastes Store ID + API key as today.
- Linking an XBTPay account the lawyer already has (they skip the box and use the existing
  Store ID / API key fields).
- Changing or resetting XBTPay passwords (XBTPay's own "Forgot password" does that).
- Storing emails anywhere else, or using them for anything but this record.

## Anti-goals (a failure even if it works)

- MoreInLaw sees, stores or logs the lawyer's XBTPay password or the invitation link.
- The paywall's XBTPay key can do anything beyond creating users (no admin, no stores, no money).
- A pending or rejected lawyer, or a client, can create XBTPay accounts.

## Constraints

- XBTPay facts (checked in its source, `GreenfieldUsersController.CreateUser`):
  - A key with only `btcpay.server.cancreateuser` cannot create admins.
  - The password is optional; the reply includes `invitationUrl`.
  - Users made by a non-admin key are unapproved, so XBTPay's "new users need admin approval"
    must stay **off** on the server.
  - Duplicate email is a validation error.
  - Register calls are rate-limited per IP.
  - The invitation link's host comes from the request. For the demo it must open on the laptop
    (`localhost:23001`): set XBTPay's external URL, or rewrite the host (builder to pick, see below).
- MoreInLaw has no user emails today (Nostr logins); the lawyer types it.
- Paywall conventions: errors as `{ error, code, details }`, live approval check (a lawyer JWT
  does not mean approved; read `account_approval`).
- Migration **140** is the next free number (`webrtc/docs/Change-Code-docs.md`); schema change
  written twice (root `db/migrations/` + `webrtc/db/dump.sql`), `db/schema.sql` regenerated,
  `db-design.md` updated.

## Approaches considered

1. **Paywall endpoint (picked).** The paywall already talks to XBTPay (`XBTPAY_URL`, store probe),
   so the create-user key sits next to the other XBTPay settings and the main backend never holds
   an XBTPay admin key.
2. **Main backend endpoint.** Has approval guards ready-made, but would need its own XBTPay client
   and a second place holding XBTPay settings.
3. **Operator does it by hand (today).** No code, but every lawyer waits for the operator; stays
   the demo fallback if the button isn't deployed.

## Decisions (dev7)

- Lives in the **paywall** (`webrtc/src-rust/paywall`).
- New setting `XBTPAY_CREATE_USER_KEY`: an XBTPay key with only "Create new users".
  Unset = feature off (endpoint answers "not available", the box is hidden).
- New setting `XBTPAY_INVITE_DELIVERY=email|screen` (default `email`):
  - `email`: XBTPay emails the link; the paywall drops its copy and never logs it.
  - `screen`: the link is returned once in the reply, shown once, never stored.
- The lawyer types their email (option A).
- One account per lawyer, stored in a new table (migration 140).
- **Email already on XBTPay: show an error** (2026-11-25). Nothing is created; the email field
  says: "XBTPay already has an account with this email. Sign in to XBTPay with it and fill in
  Store ID and API key below, or use another email."
- UI: a "Your XBTPay account" part at the top of the XBTPay section of
  `src/components/ProfileSettings/components/Wallet.tsx`, built only from patterns that file
  already uses; states and wording as in the mockup.

## Design

### Table `lawyer_xbtpay_accounts` (migration 140)

| Column | Type | Notes |
|---|---|---|
| `lawyer_id` | `INTEGER`, PK, FK → `users(id)` ON DELETE CASCADE | one row per lawyer |
| `email` | `TEXT NOT NULL` | the login they typed |
| `xbtpay_user_id` | `TEXT NOT NULL` | XBTPay's user id from the reply |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |

### Endpoints (paywall, bearer auth)

- `GET /xbtpay-account` → `200 { available: bool, approved: bool, account: { email, created_at } | null }`.
  `available` is false when `XBTPAY_CREATE_USER_KEY` or `XBTPAY_URL` is unset; `approved` is the
  live approval check, so the box can show "Not approved yet" without new props.
- `POST /xbtpay-account` body `{ email }`:
  1. Caller must be a lawyer **approved now** (live read of `account_approval`), else 403.
  2. Already has a row → 409 `XBTPAY_ACCOUNT_EXISTS`.
  3. Email must look like an email → 400.
  4. Call XBTPay `POST /api/v1/users` `{ email }` (no password) with the create-user key.
     Duplicate email → 409 `XBTPAY_EMAIL_TAKEN`. Unreachable / 5xx → 502 `XBTPAY_UNREACHABLE`.
     Rate limited → 429.
  5. Insert the row, then reply `201 { email, created_at, invitation_url? }`;
     `invitation_url` only when delivery is `screen`.
- Error codes (`{ error, code, details }`): `XBTPAY_ACCOUNT_UNAVAILABLE` 503, `NOT_APPROVED_LAWYER`
  403, `XBTPAY_ACCOUNT_EXISTS` 409, `INVALID_EMAIL` 400, `XBTPAY_EMAIL_TAKEN` 409, `XBTPAY_BUSY`
  429, `XBTPAY_UNREACHABLE` 502.
- The invitation link and the key are never logged (also not in error details).

### UI states (Wallet.tsx, website + `/app/` via `embedded`)

Shown only to lawyers, only when `available`. States, as in the mockup:
Before · Made, link on screen · Made, link by email · Account exists · Email taken (error on the
field) · XBTPay unreachable · Not approved yet (disabled, with a note).

## Tests

- Rust: approval guard (pending/rejected/client → 403), one-per-lawyer 409, email taken 409,
  unreachable 502, `screen` returns the link and `email` doesn't, link never in logs, feature off
  when the key is unset (XBTPay mocked).
- Jest: each UI state renders for website and `/app/`; the link is gone after leaving the page.
- Migration check + `db-design.md` check as CLAUDE.md requires.

## Left to the builder

- Exact Rust module/file names and the XBTPay HTTP client reuse.
- How the demo link gets the laptop host (XBTPay external URL setting vs rewriting the host in
  the paywall); prefer the XBTPay setting, no code.
- Email format check: a simple shape check is enough; XBTPay validates again.
