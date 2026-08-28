Implement reusable FullCalendar-based calendar with holiday blocking, geolocation, and UTC time refactor

> **Update:** this proposed FullCalendar v6. What actually shipped uses a different library —
> **`@event-calendar/core`** (`webrtc/package.json`, currently `5.10.0`), wired into the shared
> `AppCalendar.tsx`. Every acceptance-criteria item and design detail below that names FullCalendar
> specifically (plugin names, license notes, CSS-auto-injection upgrade notes) describes the
> library that was proposed, not the one that was built — treat those as historical rationale for
> *why* a shared calendar was needed, not as a description of the current component's internals.
> The holiday-blocking, geolocation, and UTC-normalization goals themselves did ship, per
> `webrtc/docs/calendar/calendar-fullcalendar-refactor-plan.md`.

## 💡 Story

We need to replace the two hand-rolled, non-reusable calendar UIs (client booking and lawyer availability) with a single shared calendar component so that clients and lawyers can get purpose-built calendar views without duplicating logic, and so that bookings on public holidays and across timezones stop producing incorrect or bookable-when-they-shouldn't-be slots.

## 🛠️ Acceptance Criteria

- [ ] A shared, reusable calendar component (wrapping FullCalendar, installed locally — no CDN dependency) supports at least `book`, `manage`, and `view` modes, and both the client booking page and the lawyer availability page are migrated to use it.
- [ ] Public holidays (fetched from the Nager.Date API and cached locally) are visibly marked on the calendar and cannot be selected/booked as appointment slots.
- [ ] The user's timezone (and holiday country) is auto-detected via geolocation/`Intl` APIs, with a manual override available, and slot times display correctly in the viewer's local time regardless of the lawyer's timezone.
- [ ] Booking and availability timestamps are stored and transmitted as UTC end-to-end (Postgres `timestamptz`, Rust `DateTime<Utc>`, frontend `toISOString()`), replacing the current timezone-naive handling.
- [ ] Existing booking flows (Lightning split payment, pro-bono, Nostr calendar event merge, attorney confirmation) continue to work unchanged after the migration.
- [ ] If the Nager.Date API is unreachable, the calendar still renders and functions using cached holiday data (no hard dependency on external API uptime).

## 📜 Notes

- Full implementation plan, feasibility research, and file-level breakdown: `webrtc/docs/calendar/calendar-fullcalendar-refactor-plan.md`.
- FullCalendar v6 standard plugins (`daygrid`, `timegrid`, `interaction`, `list`) are MIT-licensed; no premium/scheduler plugins are needed or should be used.
- `react-big-calendar` is currently an unused dependency and should be removed as part of this work.
- The UTC refactor touches both `webrtc/db/dump.sql` and a new migration under `db/migrations/`, plus Rust structs/queries in `src-rust` — requires `cargo sqlx prepare` after the schema change.
- All new network calls (Nager.Date fetch, geolocation) must follow `.github/instructions/error-handling.instructions.md` (route failures through `showAlert`, no empty catches, no blocking the UI on holiday-fetch failure).
- This is a larger change touching frontend, Rust backend, and DB schema — consider whether to split into sub-issues (calendar component, holiday blocking, UTC migration) before starting implementation. TBD on sequencing.

## 📚 Resources

- Implementation plan: `webrtc/docs/calendar/calendar-fullcalendar-refactor-plan.md`
- FullCalendar license: https://fullcalendar.io/license
- FullCalendar v6 upgrade notes (CSS auto-injection): https://fullcalendar.io/docs/upgrading-from-v5
- Nager.Date API docs: https://date.nager.at/api
- MDN Geolocation API: https://developer.mozilla.org/en-US/docs/Web/API/Geolocation_API
- Error handling contract: `.github/instructions/error-handling.instructions.md`
