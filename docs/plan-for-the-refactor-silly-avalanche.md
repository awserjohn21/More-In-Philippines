# Plan: UTC refactor — final backend sweep (screening/approval tables + naive bug fixes)

## Context

Prior passes converted `lawyer_time_slots` (migration 003), `invoices`/`btcpay_onchain_payments`
(004), and `pro_bono_codes`/`pro_bono_monthly_usage` (005) from naive `TIMESTAMP`/`NaiveDateTime` to
timezone-aware `TIMESTAMPTZ`/`chrono::DateTime<Utc>`. A full-repo audit (both the main Actix backend
`webrtc/src-rust/src/` and the paywall crate) for remaining naive usage found the paywall crate
source is fully clean, and all remaining naive usage is in the main backend. It falls into two tiers,
and the user chose to address **both** in this pass:

**Tier 1 — live bugs (in already-converted territory):**
- `webrtc/src-rust/src/components/database/database_query.rs:442` binds `Local::now().naive_local()`
  into `lawyer_time_slots.created_at`/`updated_at`, which are **already** `timestamptz`. This writes a
  local, tz-naive wall-clock instead of a UTC instant — the exact inconsistency this refactor removes.
  (`start_time`/`end_time` bound in the same INSERT are already `DateTime<Utc>` and correct.)
- `webrtc/src-rust/paywall/tests/btcpay_db_e2e.rs:74` and `:106` pass
  `chrono::Utc::now().naive_utc() + Duration::hours(1)` as `expires_at` into
  `create_btcpay_onchain_payment`, whose signature was changed to `DateTime<Utc>` in pass 004 — these
  test files **no longer compile**.

**Tier 2 — three still-naive tables** (`affidavit_screening_submissions`, `screening_submissions`,
`approval`) plus the structs that read them, including the confirmed mixed struct `PendingLawyerItem`
(one `DateTime<Utc>` field beside one `NaiveDateTime` field on the same query row).

Per team's standing instruction: **do not apply the new migration to the shared dev DB** — code and
migration file only, coordinate with the team before running it live.

**`.sqlx` cache note:** the affected read structs are all read via **runtime** `sqlx::query_as::<_, T>()`
(no compile-time `query!`/`query_as!` macro), so struct type changes have **no `.sqlx` impact**. The one
macro touched (`database_query.rs:444` `query!`) has no cache entry in `.sqlx/` today (only chat queries
are cached), so this change requires no `cargo sqlx prepare`. The stale/incomplete `.sqlx` cache is a
pre-existing condition, out of scope here — flag to the team separately.

## Approach

### Part A — Tier 1 bug fixes (do first; isolated, no migration needed)

1. `database_query.rs:442`: `let now = Local::now().naive_local();` → `let now = chrono::Utc::now();`.
   Drop the now-unused `Local` import if nothing else in the file uses it (let `cargo build` confirm).
2. `paywall/tests/btcpay_db_e2e.rs:74,106`: `chrono::Utc::now().naive_utc() + chrono::Duration::hours(1)`
   → `chrono::Utc::now() + chrono::Duration::hours(1)` (produces `DateTime<Utc>`, matching the param).
3. `paywall/tests/probono_service_e2e.rs:140`: `chrono::Utc::now().naive_utc()` → `chrono::Utc::now()`
   (only feeds `.month()`/`.year()` via `Datelike`, which works identically on `DateTime<Utc>`) — normalize
   for consistency.

### Part B — Tier 2 migration (same established idempotent pattern as 003/004/005)

New file `db/migrations/006_screening_utc_timestamps.sql`, three `DO $$ ... IF data_type = 'timestamp
without time zone' THEN ALTER ... TYPE timestamptz USING col AT TIME ZONE 'UTC' ... END $$;` blocks:
- `affidavit_screening_submissions` (`created_at`, `updated_at`)
- `screening_submissions` (`created_at`, `updated_at`)
- `approval` (`created_at`, `updated_at`)

Note: these three tables are seeded/created by `dump.sql` at container start (not by a Rust table-init
function like the paywall tables), so — unlike passes 004/005 — there is **no embedded self-heal
`DO $$` block to add in Rust**. The migration file + dump.sql edit are the whole DB story.

### Part C — Tier 2 dump.sql (schema loaded at container/CI start)

Change `timestamp without time zone` → `timestamp with time zone` at:
- `affidavit_screening_submissions`: `webrtc/db/dump.sql:46,47`
- `approval`: `webrtc/db/dump.sql:86,87`
- `screening_submissions`: `webrtc/db/dump.sql:441,442`

### Part D — Tier 2 Rust struct field types (all runtime `query_as`, no `.sqlx` impact)

Change `NaiveDateTime`/`Option<NaiveDateTime>` → `DateTime<Utc>`/`Option<DateTime<Utc>>` and fix the
corresponding `use chrono::...` import in each file:
- `structs/affidavit.rs:1,34,35` (`AffidavitScreeningSubmission`)
- `structs/screening.rs:1,32,33` (`ScreeningSubmission`)
- `api/superadmin_screening.rs:18,19` (`SuperAdminScreeningItem` — uses fully-qualified
  `chrono::NaiveDateTime`, no import line to change)
- `structs/auth.rs:194` (`PendingLawyerItem.created_at`) — resolves the mixed struct; then drop
  `NaiveDateTime` from the `use chrono::{DateTime, NaiveDateTime, Utc};` on line 4 → `{DateTime, Utc}`.
- `structs/database.rs:127,129` (`RequestApproval.created_at`/`updated_at`): `Option<NaiveDate>` →
  `Option<DateTime<Utc>>` (fixes both the naive issue and a date-vs-timestamp type mismatch — the DB
  columns are timestamps, not dates). `NaiveDate` on the import line 2 remains used only by the **dead**
  `DataInfo` struct (referenced only in a commented-out line, `database_query.rs:20`); leave `DataInfo`
  and the `NaiveDate` import as-is (minimal churn) — `cargo build` will confirm the import is still used.

### Part E — Frontend: no required code changes

The frontend audit confirmed the timezone-sensitive spots (onchain expiry countdown, calendar booking
filter) are all on **already-converted** tables — adding the `Z` suffix in earlier passes fixed them
with no frontend change. Every consumer of the three tables converted here
(`ApprovalRequestsPage.tsx`, `PendingScreeningsList.tsx`, `LawyerReviewDetail.tsx`, screening pages, etc.)
uses these timestamps **display-only** (`new Date(x).toLocaleString()` / date-fns `format`), which shift
toward *correct* local rendering once the backend emits UTC. **No frontend edits required.** Optional
cosmetic follow-up (not in this pass): `Admin/AdminMain.tsx:209` and `Admin/Sidebar/Sidebar.tsx:73`
render `created_at` raw and will now show a `...Z` ISO string; wrap in a formatter if desired.

## Critical files

- `webrtc/src-rust/src/components/database/database_query.rs` (bug fix, line 442)
- `webrtc/src-rust/paywall/tests/btcpay_db_e2e.rs`, `paywall/tests/probono_service_e2e.rs` (test fixes)
- `db/migrations/006_screening_utc_timestamps.sql` (new)
- `webrtc/db/dump.sql` (3 tables, 6 columns)
- `webrtc/src-rust/src/components/structs/{affidavit.rs, screening.rs, auth.rs, database.rs}`
- `webrtc/src-rust/src/components/api/superadmin_screening.rs`

## Verification

1. **Main backend build:** `cd webrtc/src-rust && cargo check` — catches the `database_query.rs` bug fix
   and all struct type changes (runtime `query_as` type mismatches surface at compile time via the
   `FromRow`/`Decode` impls).
2. **Paywall build + tests:** `cd webrtc/src-rust/paywall && cargo check --tests` — confirms the two e2e
   test files compile again after the `.naive_utc()` removal.
3. **Grep sweep:** `grep -rn "NaiveDateTime\|naive_utc\|naive_local" webrtc/src-rust/src webrtc/src-rust/paywall/src webrtc/src-rust/paywall/tests`
   — should return zero hits for production source (a bare `NaiveDate` may remain only on the dead
   `DataInfo` struct; confirm it's the sole remaining match and is unreferenced).
4. **dump.sql consistency:** `grep -n "timestamp without time zone" webrtc/db/dump.sql` — should return
   **zero** matches after this pass (all tables now tz-aware).
5. **Frontend:** `cd webrtc && npx tsc -p tsconfig.app.json --noEmit` — expected clean; no frontend files
   change in this pass.
6. **Do NOT** run migration 006 against the shared dev DB or any live database in this pass.
