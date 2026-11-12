# /app UX audit — state

Living state of the audit of the pages MoreInLaw opens inside the phone app (`/app/*`, see
`src/components/Routes/embedRoutes.ts`), for lawyers and clients. Audit only so far: no code changed.
Evidence (screenshots, notes) lives on the auditing machine until it is published as the audit page.

## How it is tested

- On a real phone (Pixel 10a), through the app itself, against the test server. Never the website
  directly, never by editing a database: every account state comes from doing the steps in the app.
- Test build: `:test` APK with WebView remote debugging on (not committed), driven by Playwright over
  adb. Both roles on the same phone, switching accounts in the app.
- Every loading placeholder is compared with the page that replaces it.
- An Android emulator was tried and dropped (too slow to drive; the host's DNS also had to be bypassed).

## Status

| Area | Status |
|---|---|
| Pro bono, main path (client signs up → requests → lawyer approves → client books → both see it) | Done, observed end to end |
| Pro bono edge cases (10 agreed) | 4 of 10: double submit, invalid fields, client cancels, rebook after cancel |
| Lawyer pages (Requests, Screening, Clients, Counsel, Gain, Calendar) | First pass done; booking detail, profile, tour left |
| Client pages (Lawyers, booking, Consultations) | First pass done; profile, tour left |
| Lawyer verification pending | Not started (needs a person for the ID photo and face check) |
| Loading placeholders vs loaded page | Booking only |
| Journey map + audit page | Not started |
| Fixes: P0 #1–5 (batch 1) | Built in both repos, tests pass; not yet on the Pixel (Online needs a merge to reach the test server) |
| Fixes: P0 #6 (batch 2) | Built in both repos, tests pass; not yet on the Pixel |
| Fixes: P0 #7 | Separate (MILA-1) |
| Pro bono request form redesign (branch `dev4-probono-form`) | Built, tsc + full jest pass (2907); client run not done (local stack not set up on this machine); not on the Pixel |

## Findings so far

P0 = stops a task or loses data. P1 = confuses, adds steps or misleads. P2 = polish.

### P0
1. **Every booking ends on a 404.** After a successful booking the client lands on `/app/booking-done`,
   which has no route under `/app` (it is in `EMBED_PATHS`, so links are prefixed, but `Routes.tsx` has no
   `booking-done` child under `EMBED_PREFIX`). The page shown is "Page not found · Case dismissed" with the
   website's own header.
2. **Downloads and copying do nothing inside the app.** The app's iframe is sandboxed without
   `allow-downloads` and has no `clipboard-write` permission (Offline, `browser-page.tsx`). Annex B-1,
   the application form and uploaded files cannot be downloaded, though a banner on every lawyer page says
   to download them before they are deleted. Pro bono codes cannot be copied.
3. **"Open certificate" does nothing**, so the lawyer cannot see the certificate before approving.
   `LawyerScreeningQueuePage.tsx` calls `window.open`, which the app's WebView blocks.
4. **Approve fails although Gain shows a code.** Gain lists a code reserved for another client as
   "Available · Active" (`ProBonoCodeManager.tsx`, filter on `!is_used` only); approval needs an unreserved
   code (`screening.rs`). The lawyer learns this only after confirming.
5. **Menu items open the website's dashboard.** When the app's sign-in hand-off does not arrive in time,
   `BridgePage.tsx` falls back to `ROLE_HOME` (`/admin/dashboard`, the website), ignoring the requested page
   and the `/app` prefix. Seen repeatedly after an expired sign-in.
6. **After sending a pro bono request, neither person sees it anywhere** except the lawyer's Screening
   list: no client status, no notification to the lawyer.
7. **Every key backup has the same file name**, and saving deletes the earlier file of that name
   (Offline, `android_export.rs`). A second account on a phone silently deletes the first account's only
   way back in. Ticketed 2026-11-10 on MoreInLaw-Offline (gitworkshop) as MILA-1: "Fix a second account's
   key backup deleting the first account's backup file".

### P1 (selection)
- The time slot chosen when requesting pro bono is forgotten; the client picks again after approval.
- Two different booking designs in one journey (request sheet vs `/app/book`).
- Booking page still offers "Request pro bono" after approval; CTA says "code" after "no code to enter".
- Cancelling uses up the free consultation without a warning; the approval notification still promises it.
- Pro bono cancel dialog warns about a Lightning wallet delaying a refund there is none of.
- ~~The lawyer's review shows unticked grounds as "No"~~ Fixed 2026-11-12: "Claimed / Not claimed",
  claimed first.
- ~~Phone number and income accept letters; both show the letter keyboard.~~ Fixed 2026-11-12: number
  keyboards, checked as you leave the field.
- With the keyboard open, the app's bottom bar sits above it and the form shrinks to a third of the screen.
- ~~Approval shows no success message and nothing about what the client receives.~~ Fixed 2026-11-12.
- ~~The success screen after requesting pro bono says the same sentence twice and nothing about next
  steps.~~ Fixed 2026-11-12: one screen, three numbered next steps, web and app alike.
- The lawyer's calendar entry has no client name and cannot be opened.
- Each page opens through the sign-in page (about 5 s, 25 s when switching accounts); the
  account-switch question shows raw keys, and its error blames the connection for an expired sign-in.
- Loading the booking page shows a spinner in a strip instead of a placeholder shaped like the calendar.
- Client home after sign-up is the lawyer's home (Certificate screening wording, no way to find help).
- Creating a client account needs two taps on "Create account" with no sign it isn't done.

## Next

1. Finish the pro bono edge cases on the Pixel: denied request → resubmit/cancel, lawyer declines,
   used/expired code, two clients racing a slot, back/refresh mid-form, offline submit.
2. Lawyer verification pending (with a person for the ID and face check).
3. Placeholder check on every journey screen; booking detail, profile, tours.
4. Journey map and the audit page; agree fix batches.

## Changelog

- 2026-11-12: Pro bono request form redesign (artifact approved first). Philippines: lawyer chosen
  first, then five steps (About you, Income, Case, Documents, Check and send) with "Step n of 5",
  an English/Tagalog switch, errors under each field, Next naming what is missing, review with Edit,
  "Leave without sending?" on back, close and the phone's back button. Full name prefilled from
  the profile. "Notes for reviewer" removed (the server discarded it); "add the signed copy later"
  promise removed (no way to do it). Outside the Philippines: same lawyer card, inline error.
  Lawyer review grounds read Claimed / Not claimed; approve and decline toasts say what the client
  gets. `form_data` keys and order unchanged; no backend change. Not yet run against a backend.
  Noticed, out of scope: the time slot is still forgotten between request and approval; the
  keyboard still covers the bottom bar inside the app; Tagalog summaries of the grounds need a
  native speaker's check.

- 2026-11-11: Fix session. Design canvas (before/after per fix) approved. Built:
  #1 `/app/booking-done` page; `/app` routes now come from one list (`EMBED_ROUTES`) with a test
  that every `EMBED_PATHS` entry has a route. #2 Online hands downloads to the app
  (`vd-app-features` / `vd-save-file`, app origins only); the app saves them to
  Documents > MoreInLaw without replacing a same-named file and says saved or not; iframe gets
  `clipboard-write` and `allow-downloads`; Gain copy reports Copied / Couldn't copy. #3 files open
  in a page dialog instead of `window.open`. #4 paywall returns `reserved_client_npub`; Gain lists
  "Given to clients" apart from Available; Approve is disabled with the reason and a Generate link
  when no free code is left. #5 bridge asks the app once more, then opens `then` under `/app`.
  #6 `probono_requested` notification to the lawyer (same transaction as the request);
  submissions return `code_used`; client Consultations shows pro bono requests until booked;
  request-sent screen says what happens next. Device verification pending.

- 2026-11-10: Audit started. Pro bono main path tested end to end on the Pixel; 7 P0 and about 30 P1/P2
  findings recorded. Emulator tried and dropped.
