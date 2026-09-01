Build a purpose-built MiniCalendar for the Client booking flow, matching its own distinct design spec

## 💡 Story

`Client/BookingPage.tsx`'s schedule step was using the shared `AppCalendar` widget (the same one the Lawyer Schedule tab and Super Admin use — Tech Admin also used it at the time this was written, but that role and its calendar were removed entirely in migration 045/AD-100), but the Client-View-Lawyer-List-Handoff brief specifies a MiniCalendar with its own distinct behavior — clamped-to-+3-months navigation, an always-6-row/42-cell grid, and today/selected cell states (accent-filled circle vs. accent-soft fill) that don't match the Lawyer Schedule tab's brief at all (unclamped nav, no fixed row count). Reskinning the shared `AppCalendar` to match either spec would have broken the other's consumers — this was already flagged and deliberately deferred (see `UI-UX-REWORK-PROGRESS-2026-07-21.md` §12, Track 2).

Separately, the time-slot list only ever rendered *available* slots — a booked/blocked slot was filtered out entirely rather than shown, so the brief's "taken" visual state (struck through) had no way to appear, since taken slots were never in the list to begin with.

This closes both gaps with new, purpose-built components on top of the same real data — `AppCalendar` itself is untouched.

## ✅ Changes Done

- [x] New `Client/Calendar/MiniCalendar.tsx` — always-6-row/42-cell grid (padded with adjacent-month days, dimmed and unclickable), month nav clamped to `today .. today+3 months` (next/prev arrows disable at the clamp), today rendered as an accent-filled circle, the selected day gets an accent-soft cell background (a separate visual layer from the today-circle, so a day can be both at once without visual conflict), and the existing real per-day availability dot (green/yellow/red, from `getAvailabilityIndicator` — unchanged logic) carried over unmodified.
- [x] New `getAllSlotsForDate` in `bookingAvailability.ts` — same real `generateDayTimeSlots` + `isSlotUnavailable` logic as the existing `getAvailableSlotsForDate`, but taken slots are marked `available: false` instead of being filtered out of the list. Needed because you can't render a "taken" state for a slot that was never returned.
- [x] `BookingPage.tsx`'s time-slot buttons now render three real states: available (outlined/selectable), selected (filled), and taken (disabled + struck through) — previously only available/selected existed, since taken slots weren't in the list.
- [x] Wired `MiniCalendar` into `BookingPage.tsx` in place of `AppCalendar`, removing the now-unused `dayEvents`/`unavailableSlotToEvent` plumbing that only existed to feed `AppCalendar`'s `events` prop.

## 🧪 Verification

- `./node_modules/.bin/tsc -p tsconfig.app.json --noEmit` — clean, zero new errors.
- `./node_modules/.bin/eslint` on all three touched/new files — clean.
- `./node_modules/.bin/jest src/__tests__/calendar/bookingAvailability.test.ts` — all 12 pre-existing tests still pass unchanged, confirming `getAllSlotsForDate` is a pure addition that doesn't touch `getAvailableSlotsForDate`'s existing behavior.
- Full suite: 203/208, same 5 pre-existing unrelated failures, zero new regressions.
- **Not verified**: no browser available in this environment — the grid math (42-cell padding, clamp behavior, cell visual states) is logically reviewed but not visually confirmed.

## 📜 Notes

- `AppCalendar` itself was not touched — still shared by `LawyerScheduleOverview.tsx` and the legacy `Client/Calendar/calendar.tsx` — `TechAdmin/TicketDeadlineCalendar.tsx` no longer exists, removed along with the Tech Admin role (migration 045/AD-100).
- Not yet done from the brief's MiniCalendar/slot spec: the mobile stacking layout (modal grid → single column below ~720px, sticky footer) — tracked as the remaining open item in Track 2 of `UI-UX-REWORK-PROGRESS-2026-07-21.md` §12.
- Companion piece to `../calendar/lawyer-schedule-tab-cleanup.md` — that ticket covers Track 1 (the Lawyer Schedule tab side of the same overall calendar redesign).
