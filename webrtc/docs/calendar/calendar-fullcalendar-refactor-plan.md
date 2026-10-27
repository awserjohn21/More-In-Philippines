# Calendar Refactor Plan: Reusable FullCalendar + Holiday Blocking + Geolocation + UTC

> **Status:** Planned — not yet implemented.
> **Scope:** Replace the two bespoke calendars with one reusable FullCalendar-based component;
> add Nager.Date public-holiday blocking, Geolocation/timezone detection, and a full UTC time refactor.

---

## Context

MoreInLaw - Online has **two hand-rolled month-grid calendars** built from raw `Date`/`date-fns` math — no calendar library is actually used:

- **Client booking** — `webrtc/src/components/Client/Calendar/calendar.tsx` (~1822 lines, MUI). Booking slots are **hard-coded** (`generateDayTimeSlots`, line ~160): fixed hourly slots 08:00–16:30; availability computed client-side by intersecting with fetched unavailable slots.
- **Lawyer availability** — `webrtc/src/components/Admin/Calendar/LawyerCalendar.tsx` (~720 lines, Bootstrap + inline styles), plus a second hand-built date/time picker.

`react-big-calendar` is a dependency but **imported nowhere** (dead dep).

Time is **timezone-naive end-to-end**: Postgres `timestamp without time zone`, Rust `chrono::NaiveDateTime`, and the frontend strips the `Z` (`toLocalISOString` at `LawyerCalendar.tsx:164`, `formatForNaiveDateTime` at `LightningPaymentModal.tsx:650`). A lawyer and client in different zones see mismatched times — a latent bug.

**Goal:** one **reusable calendar component** wrapping FullCalendar v6 (installed locally — no CDN, so no API-outage risk), configurable per user type (client = book-only; lawyer = manage availability + see bookings + own events; view-only). Add **public-holiday blocking** (free, keyless Nager.Date API, cached locally), **geolocation/timezone detection** for correct holiday country + local-time display, and a **full UTC refactor** so cross-timezone bookings are correct.

**Confirmed decisions:** reusable component (multiple per-role calendars on different pages) · Geolocation API used · **block booking on public holidays** · **full UTC refactor**.

---

## Feasibility notes (verified)

- **FullCalendar v6 standard plugins** (`daygrid`, `timegrid`, `interaction`, `list`) are **MIT-licensed** — free for commercial use. Use only these; **no premium/scheduler plugins** (those require a paid license). <https://fullcalendar.io/license>
- **v6 injects its own CSS via JS** — no manual CSS import / build config needed (unlike Quill/Bootstrap). <https://fullcalendar.io/docs/upgrading-from-v5>
- Installed via npm → bundled by Vite → **works offline, no runtime CDN dependency**.
- `timeZone: 'local'` is the default and needs **no** extra tz plugin — pairs perfectly with UTC-in-DB / local-in-UI.
- **Nager.Date:** `GET https://date.nager.at/api/v3/PublicHolidays/{Year}/{CountryCode}`, no API key, CORS-enabled, unlimited. Also `/AvailableCountries` for the manual override dropdown. <https://date.nager.at/api>

---

## Approach

### 1. Install FullCalendar (local, MIT only)
Add to `webrtc/package.json`: `@fullcalendar/core`, `@fullcalendar/react`, `@fullcalendar/daygrid`, `@fullcalendar/timegrid`, `@fullcalendar/interaction`, `@fullcalendar/list`. Remove the dead `react-big-calendar` + `@types/react-big-calendar`. No CSS import required.

### 2. New reusable calendar module — `webrtc/src/components/Calendar/` (shared)

- **`AppCalendar.tsx`** — thin wrapper around `<FullCalendar>`. Props-driven, role-agnostic:
  - `mode: 'book' | 'manage' | 'view'` — controls `selectable`, `editable`, `initialView` (`timeGridWeek` for booking/manage, `dayGridMonth`/`listWeek` for overview).
  - `eventSources: EventSourceInput[]` — caller supplies any mix of: bookings, unavailable slots, lawyer-created events, holiday background events.
  - callbacks `onSelectSlot`, `onEventClick`, `onEventChange`.
  - `businessHours` + `slotDuration` (replaces the hard-coded `generateDayTimeSlots`; per-lawyer hours can later come from the backend).
  - `timeZone='local'`, `holidayCountry`, and a `selectAllow` guard that **rejects selections landing on a holiday or unavailable slot** (this is where holiday-blocking is enforced for `mode:'book'`).
- **`types.ts`** — `CalendarMode`, event/source shapes, mapping helpers from existing `LawyerTimeSlot` / `UnavailableSlot` / booking DTOs → FullCalendar `EventInput`.
- **`holidays.ts`** — `fetchHolidays(year, countryCode)` using native `fetch` (per error-handling contract — check `res.ok`, route failures through `showAlert`), **cached in `localStorage`** keyed by `year:CC` (holidays are stable) so a Nager outage falls back to cache. Exposes `isHoliday(date, holidays)` and holiday→background-event mapping. On cache-miss + fetch failure: degrade gracefully (calendar still works; log + non-blocking warning).
- **`timezone.ts`** — `getUserTimeZone()` = `Intl.DateTimeFormat().resolvedOptions().timeZone`; `timeZoneToCountry(tz)` via a small bundled IANA-zone→ISO-3166 map (**fully offline**, no reverse-geocoding API — consistent with the "no external dependency" goal). Country auto-detected but **user-overridable** via a Nager `/AvailableCountries` dropdown.
- **`useGeolocation.ts`** (extract, in `webrtc/src/components/Utils/`) — lift the privacy-hardened `watchPosition` + `ngeohash` pattern that already exists inline in `lawyers.tsx:181-248` into a reusable hook. Reused by `lawyers.tsx` (refactored to consume it) and available to the calendar as an optional "detect my location" affordance. Per the [MDN Geolocation API](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation_API): permission-gated; handle `denied`/`unavailable`/`timeout`; never block the core flow on it.

### 3. Rewire the two calendar surfaces onto `AppCalendar`

- **Client** `calendar.tsx`: replace `renderMonthView`/`renderDayView`/`generateDayTimeSlots`/`getAvailabilityIndicator` (lines ~160–660) with `<AppCalendar mode="book" .../>`. Keep untouched: chat panel, pro-bono dialog, `LightningPaymentModal`/`OnchainPaymentModal` mounting, "My Scheduled Video Conferences". `onSelectSlot` opens the existing payment flow. Holiday + unavailable slots become non-selectable event sources.
- **Lawyer** `LawyerCalendar.tsx`: replace the hand-built grid + date picker with `<AppCalendar mode="manage">`; drag/select creates unavailable slots (`POST /add_unavailable_slot`); bookings + Nostr events shown read-only. Keep `<BookingRequests/>`.
- **Preserve the Nostr dual-source merge:** existing `fetchNostrCalendarEvents` / `fetchLawyerNostrCalendarEvents` (`Admin/Calendar/NostrCalendar.tsx`, `Client/Calendar/NostrCalendar.tsx`) feed one of the `eventSources`.

### 4. Full UTC refactor (time stack)

- **DB:** migrate `lawyer_time_slots.start_time/end_time` and `split_payment_sessions` timestamp columns from `timestamp without time zone` → `timestamptz`. Update `webrtc/db/dump.sql` (loaded at container startup) **and** add a migration under `db/migrations/` (e.g. `00X_utc_timestamps.sql`, `ALTER TABLE ... TYPE timestamptz USING start_time AT TIME ZONE 'UTC'`) for existing DBs. Assume existing naive values were UTC-intended; document the `AT TIME ZONE` assumption.
- **Rust** (`src-rust/src/components/structs/database.rs`, `database_query.rs`): `chrono::NaiveDateTime` → `chrono::DateTime<Utc>` in affected structs/queries (`LawyerTimeSlot`, `NewBookedSlot`, `NewUnavailableSlot`, `LawyerBookingWithPayment`, etc.). Run `cargo sqlx prepare` to regenerate `.sqlx/`.
- **Frontend serialization:** replace `toLocalISOString` and `formatForNaiveDateTime` with plain `date.toISOString()` (UTC `Z`); parse server responses with `parseISO`/`new Date` (already tz-aware for `Z` strings). FullCalendar renders in the viewer's local zone.
- Apply the same to the paywall crate (`src-rust/paywall/`) only where it reads/writes these timestamp columns.

### 5. GitHub tracking issue (the requested "commit issue")
First implementation step: `gh issue create` — title `feat(calendar): reusable FullCalendar with holiday blocking, geolocation & UTC refactor`, body = scope/checklist above, label `enhancement`.

---

## Critical files

- **New:** `webrtc/src/components/Calendar/{AppCalendar.tsx,types.ts,holidays.ts,timezone.ts}`, `webrtc/src/components/Utils/useGeolocation.ts`, `db/migrations/00X_utc_timestamps.sql`
- **Modified:** `Client/Calendar/calendar.tsx`, `Admin/Calendar/LawyerCalendar.tsx`, `Client/Lawyers/lawyers.tsx`, `Client/Calendar/LightningPaymentModal.tsx`, `package.json`, `db/dump.sql`, `src-rust/.../structs/database.rs`, `src-rust/.../database/database_query.rs`, `.sqlx/`
- **Reuse:** `apiClient` / `extractApiError` (`Utils/apiClient.ts`) for backend calls, `showAlert` (`Utils/AlertContext.tsx`) for all error surfacing, existing geolocation + geohash pattern.

---

## Error-handling compliance

Per `.github/instructions/error-handling.instructions.md`: the Nager `fetch` and geolocation must never swallow errors — `catch` → `showAlert` (`"warning"` for geolocation-denied / holiday-fetch-degraded, `"danger"` for booking failures) + `console.error`. No empty catches. Holiday fetch failure degrades gracefully (cache fallback) and must not block calendar rendering.

---

## Verification

1. `cd webrtc && npm install && npx tsc --noEmit && npm run lint` — types + lint clean.
2. `npm run dev` — client booking calendar: FullCalendar renders, slots reflect lawyer availability, **a public-holiday cell is non-selectable**, unavailable slots greyed. Book a slot → existing Lightning flow opens and completes.
3. Cross-timezone check: change OS timezone (or override), reload — a slot booked as 10:00 in zone A shows correct wall-clock in zone B (validates UTC round-trip).
4. Lawyer calendar (`/admin/calendar`): drag-create an unavailable slot → `POST /add_unavailable_slot` succeeds; bookings + Nostr events visible read-only; `BookingRequests` unaffected.
5. Backend: `cd src-rust && cargo build --release && cargo clippy && cargo sqlx prepare` clean after the `timestamptz` change.
6. Integration: `docker compose --env-file .env.test up --exit-code-from newman --abort-on-container-exit` (loads updated dump.sql; verifies booking endpoints round-trip UTC).
7. Holiday-outage resilience: block `date.nager.at` in devtools → confirm cached holidays still load and calendar remains usable.
