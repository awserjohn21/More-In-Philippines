Rebuild the Lawyer View Schedule tab: shared shell, guarded route, theme-aware colors, and a purpose-built month grid + day-detail rail

## 💡 Story

The Lawyer View Schedule tab (`Admin/Calendar/LawyerCalendar.tsx`) predates the Stage 4 redesign and never got folded into it: it had no shared navigation shell, its route had no auth guard at all (unlike every other lawyer route), its styling was a leftover plain-CSS-module page with ~89 hardcoded hex colors (including a large block of dead CSS from before this page was migrated to the shared `AppCalendar` component), and — even after that cleanup — it still rendered the generic shared `AppCalendar` widget rather than the bespoke month-grid + sticky day-rail the Lawyer View brief's §4 actually specifies.

This ticket covers three passes: Phase 1 closed the groundwork gaps (shell, route guard, dead CSS, theme-aware colors). Phase 2 replaced `AppCalendar` on this page with two new purpose-built components matching §4's actual spec. Phase 3 matched the page against an actual reference screenshot (light + dark) of the target design, moved the Home tab's Holidays card here (beside the calendar, where it's actually relevant), and added a real pending-request hint. `AppCalendar` itself was never touched in any phase — it stays shared by 4+ other consumers (Client booking calendar, Super Admin schedule overview, Tech Admin ticket calendar, removed — Tech Admin role and TicketDeadlineCalendar were deleted in migration 045/AD-100, after this doc was written) with their own, different specs; see the companion `client-booking-calendar-minicalendar.md` ticket for that side, and `UI-UX-REWORK-PROGRESS-2026-07-21.md` §12 for the two-track plan both of these come from.

## ✅ Changes Done

**Phase 1 — shell, route guard, dead code, theme colors:**
- [x] Added `<LawyerTopBar activeTab="schedule">` — gives the Schedule tab the same nav strip (including a real way back to Dashboard) every other Lawyer View tab already has.
- [x] Fixed `/admin/calendar` having no `ProtectedRoute` wrapper at all — it was the only lawyer route missing one. Added `allowedRoles={["lawyer"]}`, matching every sibling route.
- [x] Audited `LawyerCalendar.module.css` against the actual JSX and found only 20 of ~64 defined classes were referenced anywhere. Deleted the ~44 dead ones — an entire unused custom month-grid and an entire unused custom date/time-picker, left over from before this page used `AppCalendar`.
- [x] Removed a dead `:root { --background-color; --text-color }` block and fixed `color-scheme: light` → `color-scheme: light dark`, so native form controls (date inputs, the whole-day checkbox) stop being forced into light-mode chrome regardless of the app's actual theme.
- [x] Migrated every remaining hardcoded hex color (17 in the TSX, the rest in the CSS module) to the MUI theme: CSS-module colors now read `var(--cal-*)` custom properties, set inline from `useTheme()` (CSS Modules can't reference `theme.palette.*` at build time). Inline TSX styles (AM/PM buttons, Cancel Slot button) read `theme.palette.*` directly.
- [x] Deduplicated 4 near-identical AM/PM button style blocks into one `periodButtonStyle(active)` helper, and 4 identical time-input style blocks into one `timeInputStyle` constant.

**Phase 2 — real month grid + day-detail rail, replacing `AppCalendar` on this page:**
- [x] New `Admin/Calendar/LawyerMonthGrid.tsx` — exports both `LawyerMonthGrid` (default) and `LawyerDayDetailRail` (named), kept in one file since they're only ever used together and would otherwise duplicate the same tone/label helpers.
- [x] `LawyerMonthGrid`: unclamped month nav (page to any month), rows padded to a multiple of 7 (not a fixed 6 — different from the Client View MiniCalendar's always-42-cell grid), weekend dimming, today = accent-filled circle, selected = accent-soft cell, ≤2 event chips per day + "+N more" overflow, a 3-tone legend (Booked/Unavailable/Note).
- [x] `LawyerDayDetailRail`: sticky (desktop) panel listing the selected day's real events, tone-colored left border, empty state, click re-uses the same delete-eligibility check as the grid.
- [x] Real holiday overlay restored: this got dropped mid-rebuild when `AppCalendar` (which consumed `useHolidays`' data) was removed — caught it before finishing and wired `holidays` through to `LawyerMonthGrid`, which now shows a warning-toned dot + cell border + the holiday name as a tooltip. Same real `date.nager.at` data the old view used, not fabricated.
- [x] Header changed from a single "My Calendar" `h1` to the brief's eyebrow ("My Calendar") + serif H1 ("Schedule") pattern.
- [x] Removed the now-redundant old 2-state Legend JSX block — `LawyerMonthGrid` renders its own 3-tone legend now.
- [x] Regenerated the (manually-maintained, no build-time generator exists per `package.json`) `LawyerCalendar.module.css.d.ts` to match reality, twice — once after Phase 1's dead-class removal, again after Phase 2 added `scheduleBody` and removed the now-redundant `legend*`/`bookedColor`/`unavailableColor` classes.

**Phase 3 — matched against a real reference screenshot (light + dark), moved Holidays here:**
- [x] Removed the "Upcoming Holidays" card from the Home tab (`AdminMain.tsx`) entirely, along with its now-unused `useHolidays`/`detectUserCountry` calls and imports there.
- [x] Added a real Holidays panel to the Schedule tab's right column, below the day-detail rail — same real `date.nager.at` data (`useHolidays`, already fetched on this page for the month-grid's holiday dots), just relocated to sit next to the calendar it actually affects instead of a disconnected dashboard card.
- [x] Added a real pending-request hint card: a second fetch to `/db_api/lawyer_bookings` (same source and `attorney_confirmed` check the Home tab's Requests rail already uses) for a real count, shown as "{n} pending request(s) — confirm them from Home to lock the slot." Only renders when the count is actually > 0.
- [x] Visual tuning pass against the reference screenshots: day cells given more rounded corners (radius 2 → ~8px), event chips changed from a left-border-only rectangle to a bordered rounded chip with a colored left accent, matching the reference's chip look more closely.

## 🚫 Deliberately not built / not matched (real trade-offs, not oversights)

- **Drag-to-reschedule and resize are gone.** The old `AppCalendar`-based view supported dragging/resizing unavailable slots. The brief's own month-grid spec has no drag interaction at all — every day cell is just `cursor: pointer` for selection. Removing these matches the actual spec; it's a real capability lost from the old view, not an unplanned regression. Rescheduling now means: cancel (still works) + create a new slot (still works, unchanged modal).
- **Legend labels don't match the reference screenshot's exact wording ("Ready / request" and "Completed").** The reference screenshot appears to be the original design-brief mockup rendered with its own sample data (the same fictional clients — Bianca, Marcus, Oliver, Nathaniel, Grace — named in the brief's §10 sample-data list) rather than a screenshot of this app with real data. Its legend describes **live consultation status** (a request awaiting confirmation, a consultation currently in progress, one already finished) — states that require tracking which specific booking is "ready to join right now" or "completed", which this page's data source (`/db_api/lawyer_unavailable_slots`, real `booked`/`unavailable` status only) has no way to know. Relabeling the legend to match the screenshot's text without that underlying data would be presenting fabricated states as real, which is the one thing this project has consistently refused to do everywhere else. Kept the honest 3-tone legend instead (Booked/Unavailable/Note, matching what the real data actually distinguishes) with the reference's visual treatment (dot + label, same spacing). **Documented here to fix later**: if/when this page (or a shared hook) starts cross-referencing `/db_api/lawyer_bookings`' `attorney_confirmed` flag and real elapsed-time-vs-slot-time to derive a genuine ready/in-progress/completed status per event, the legend and chip tones should be revisited to match the reference exactly.
- **No "PENDING" state on individual day-rail rows.** The reference's day rail doesn't literally show per-row `PENDING` badges either (its "3 consultations" list rows are all real-looking bookings), but the pending-count hint card below it is real here — see Changes Done above. Cross-referencing individual calendar days against pending bookings (to mark specific rows, not just an aggregate count) is a further real gap, tracked here rather than faked.
- **No client name on chips/rows.** Same real gap as the Phase D/E Home-tab tickets — this endpoint returns `client_id` only, no name/npub join. Chips show time + "Booked"/reason text instead.

## 🧪 Verification

- `./node_modules/.bin/tsc -p tsconfig.app.json --noEmit` — zero new errors across all three phases (only the one pre-existing, unrelated `CalendarEvent`/`event_type` typing error, confirmed present before this ticket started).
- `./node_modules/.bin/eslint` on every touched/new file — clean.
- Phase 1: `grep -noE "#[0-9a-fA-F]{3,6}"` across both files — zero hits (was 89). Cross-checked every CSS class referenced in the TSX against every class defined in the module — no broken references.
- Full Jest suite, checked after each phase: 203/208 passing all three times, same 5 pre-existing unrelated failures (`@event-calendar/core` ESM shim, `nostr-tools` import mismatch) — zero new regressions.
- **Not verified**: no browser in this environment — colors, grid math (row-padding, holiday lookup, tone mapping), and the actual pixel-level match against the reference screenshots (chip roundness, spacing, dark-mode toggle behavior) are logically reviewed, not visually confirmed.

## 📜 Notes

- Companion to `client-booking-calendar-minicalendar.md` in this same folder — together these two tickets close out both tracks of the two-track calendar redesign plan (`UI-UX-REWORK-PROGRESS-2026-07-21.md` §12).
- If drag-to-reschedule turns out to be a real, wanted capability (rather than just a brief-spec omission), it needs to be deliberately added as new functionality on top of the new grid — not restored, since the new grid was never built with drag support.
