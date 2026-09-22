# Shared DB catch-up (local → shared LAN DB)

**Goal:** bring the shared team dev DB (`auto_admin@192.168.1.74:5432/auto_db`) up to the schema
that development has been running against locally, so every dev on `./scripts/switch-env.sh lan`
gets a working schema.

**Nothing new is added to the schema here.** The changes are already committed as migration files
(`db/migrations/008`–`014` + `webrtc/db/006_attorney_confirmed.sql`); they were simply never applied
to the shared DB. This doc is the runbook to apply that existing, idempotent set to shared.

## How the delta was determined

A live schema diff (`migra`) of local vs shared, cross-checked by probing the shared catalog
directly. Shared sits at ~migration 007 and was confirmed **missing**:

| Missing on shared | Provided by |
|---|---|
| `calendar_events` table (+ `event_type`) | `008_calendar_events.sql`, `009_calendar_event_type.sql` |
| `user_invites`, `admin_persona_profiles`, `users.is_paralegal` | `010_user_invites_and_paralegal.sql` |
| `support_tickets.due_date` | `011_ticket_due_date.sql` |
| `audit_logs` table | `012_audit_logs.sql` |
| `persona_tab_permissions` table **+ seed matrix** | `013_persona_tab_permissions.sql` |
| `support_tickets.severity`, `.diagnostic_context`, widened `reporter_role` check | `014_universal_escalation.sql` |
| `lawyer_time_slots.attorney_confirmed` | `webrtc/db/006_attorney_confirmed.sql` |

After applying this set to a throwaway clone of shared's schema, a re-diff against local showed
**no remaining real differences** — only the deliberate exclusions below (plus cosmetic
drop/re-add churn of two already-identical CHECK constraints, which is a no-op).

## Deliberately NOT applied (and why)

The schema diff also suggested three destructive/regressive changes that we intentionally **skip** —
do **not** run these against shared:

1. **`DROP TABLE split_payment_sessions`** (and its pkey/sequence) — dead table from the pre-dynamic
   -Lightning flow. It no longer exists locally, but on shared it still holds **19 real rows**.
   Leaving it is harmless (no current code path touches it); dropping it would destroy history.
2. **`ALTER TABLE lawyer_time_slots DROP COLUMN payment_session_id`** (+ its unique index) — same
   era; **8 non-null values** on shared. Unused by current code, left in place.
3. **`ALTER COLUMN affidavit_screening_submissions.lawyer_registry_website SET NOT NULL`** — this is
   a **stale-local regression**. The committed source of truth (`webrtc/db/affidavit_screening.sql`,
   commit `00fbaf5`) makes this column **nullable** on purpose ("registry website is now an
   independent profile field, not a required per-submission field"). Shared is already correct
   (nullable); the local DB is behind. Propagating NOT NULL would reintroduce the removed
   requirement — so it is excluded.

(Cleaning up items 1–2 is a separate, out-of-scope decision.)

## Apply procedure (operator, backup-gated)

Run from repo root, against the **shared** DB. `⚠️ 008 is destructive`: it moves
`unavailable`/`cancelled` rows out of `lawyer_time_slots` into `calendar_events` and **deletes** them
from the source (wrapped in a transaction; idempotent via a `NOT EXISTS` guard). The backup in step 1
is mandatory, not optional.

```bash
# Shared connection — take from webrtc/.env's "# LAN" line (never commit the password).
# Example shape (fill in the real password):
SHARED='postgresql://auto_admin:<PW>@192.168.1.74:5432/auto_db'

# 1. BACKUP shared first (schema + data). Keep this file until the team confirms shared is healthy.
pg_dump -Fc "$SHARED" > shared_auto_db_backup_$(date +%Y%m%d_%H%M).dump

# 2. Apply the catch-up set, in order. Each file is idempotent (safe to re-run).
for f in \
  db/migrations/008_calendar_events.sql \
  db/migrations/009_calendar_event_type.sql \
  db/migrations/010_user_invites_and_paralegal.sql \
  db/migrations/011_ticket_due_date.sql \
  db/migrations/012_audit_logs.sql \
  db/migrations/013_persona_tab_permissions.sql \
  db/migrations/014_universal_escalation.sql \
  webrtc/db/006_attorney_confirmed.sql ; do
  echo ">> applying $f"
  psql "$SHARED" -v ON_ERROR_STOP=1 -f "$f" || { echo "FAILED at $f — stop, investigate, restore if needed"; break; }
done
```

Rollback if needed: `pg_restore --clean --if-exists -d "$SHARED" shared_auto_db_backup_*.dump`
(or restore into a fresh DB), since there is nothing to unwind against migration by migration.

The shared DB does contain a `_sqlx_migrations` table, but **do not read it as a record of what
has been applied.** It is a dead vestige of an abandoned `sqlx migrate` workflow: as of
2026-09-14 it stops at version 32, was last written 2026-08-05, and is missing rows even within
that range (18–22, 27, 29, 30) — against 64 migration files on disk up to `066`. It reports
`065` and `066` as unapplied when both are verifiably present. Since nothing maintains it,
renumbering a migration file stays safe file-rename churn. To check whether a migration landed,
query for the object it creates (see [Verification](#verification) below), never this table.

## Verification

```bash
# a. Objects now present on shared
psql "$SHARED" -c "select to_regclass('public.calendar_events'), to_regclass('public.user_invites'),
  to_regclass('public.audit_logs'), to_regclass('public.persona_tab_permissions');"
# b. 013 seed populated (expect 24 rows: 3 roles × 8 tab_keys)
psql "$SHARED" -c "select count(*) from public.persona_tab_permissions;"
# c. Backend boots clean against shared
./webrtc/scripts/switch-env.sh lan && (cd webrtc/src-rust && cargo run)   # no missing-relation errors at startup
# d. Smoke-test endpoints backed by the new tables (expect 200s, not 500s):
#    GET /api/audit_logs, GET /api/tab_permissions/me, POST /api/tickets
```

## Follow-on set (018–022)

This runbook was written for the 008–014 delta. Migrations **018–022** landed afterwards and are
**not** covered by the loop above; apply them in numeric order once shared is caught up:

```bash
for f in db/migrations/0{18,19,20,21,22}_*.sql ; do
  echo ">> applying $f"
  psql "$SHARED" -v ON_ERROR_STOP=1 -f "$f" || { echo "FAILED at $f — stop, investigate"; break; }
done
```

> **Numbering note:** these were originally cut as 015–019 directly off the 008–014 delta, but
> that range collided with migrations independently in flight on `ann-dev` (015) and `teammate-a-dev`
> (015, 016). This series was shifted up to 018–022 to clear both — see
> `webrtc/docs/Change-Code-docs.md` for the full branch-by-branch allocation and the still-open
> ann↔teammate-a collision at 015, which this repo does not resolve.

Two of these need a word of warning:

- **`021_tab_permissions_authoritative.sql`** flips `persona_tab_permissions` from sidebar-visibility
  data into a real authorization source and adds a `CHECK` constraint. It force-closes every pair
  outside the eligibility ceiling — a Host who had manually enabled `accounts` or `tab_permissions`
  for tech_admin/paralegal will see that setting reverted (by design).
- **`022_account_deletion_integrity.sql`** is **structural and partly destructive**. It rewrites
  every FK referencing `public.users` (11 of which previously defaulted to `NO ACTION`), relaxes
  three `NOT NULL` actor columns, and **deletes orphaned `refresh_tokens` rows** — those are
  sessions belonging to accounts that no longer exist, and they must go before the new FK can be
  validated. Anyone holding such a token is logged out. **Take the step-1 backup before running it.**

Verify 022 landed correctly — expect `0`, then `2`:

```bash
psql "$SHARED" -c "select count(*) from pg_constraint
  where contype='f' and confrelid='public.users'::regclass and confdeltype='a';"   -- NO ACTION leftovers
psql "$SHARED" -c "select count(*) from information_schema.columns
  where table_name='users' and column_name like 'deactivated%';"
```

## Follow-on: migration 045 (Tech Admin role removal, issue #272 / AD-100)

**`045_remove_tech_admin_role.sql` is destructive — take a fresh backup before applying it,**
even if step 1's backup from an earlier catch-up run is still around. It drops
`users.is_tech_admin`/`is_head_tech_admin`, the `tech_admin_submissions` and
`ticket_escalation_history` tables outright, and the entire ticket-board lifecycle on
`support_tickets` (`status`, `assignee_tech_admin_id`, `escalated_by_tech_admin_id`,
`escalation_*`, `resolution_notes`, `resolved_at`, `needs_attention`, `due_date`). Every existing
`tech_admin` account, invite, and badge is converted to `paralegal` first — nothing is deleted at
the account level, only the columns/tables the removed role and ticket board owned.

```bash
pg_dump -Fc "$SHARED" > shared_auto_db_backup_$(date +%Y%m%d_%H%M)_pre045.dump
psql "$SHARED" -v ON_ERROR_STOP=1 -f db/migrations/045_remove_tech_admin_role.sql
```

Verify: expect zero rows back from the first query (no `tech_admin` accounts survive
unconverted) and `paralegal` counts to have grown correspondingly.

```bash
psql "$SHARED" -c "select count(*) from information_schema.columns
  where table_name='users' and column_name='is_tech_admin';"   -- expect 0 (column gone)
psql "$SHARED" -c "select count(*) from public.users where is_paralegal;"
```

`cargo sqlx prepare` must be re-run after applying 045 — it drops and adds columns that
`query!`/`query_as!` call sites depend on.

## Follow-on: migrations 048/049 (Admin Calendar task assignment)

`048_calendar_events_task_assignment.sql` / `049_calendar_events_task_status_check.sql` add
`assignee_user_id`, `created_by_user_id` (backfilled `NOT NULL`), and `task_status` to
`calendar_events`, plus the widened `event_type` CHECK (adds `'task'`) and the task-status
CHECKs. **Any backend pointed at a DB missing these columns will 500 on every endpoint that
touches `calendar_events`** — including the pre-existing lawyer calendar endpoints
(`add_unavailable_slot`, `all_unavailable_slots`), not just the new `/db_api/admin/schedule/*`
routes, since `add_unavailable_slot`'s `INSERT` was updated to populate the new `NOT NULL`
`created_by_user_id` column. Non-destructive (additive columns, existing rows backfilled) but
apply both in order, same as any other pair here:

```bash
pg_dump -Fc "$SHARED" > shared_auto_db_backup_$(date +%Y%m%d_%H%M)_pre048.dump
psql "$SHARED" -v ON_ERROR_STOP=1 -f db/migrations/048_calendar_events_task_assignment.sql
psql "$SHARED" -v ON_ERROR_STOP=1 -f db/migrations/049_calendar_events_task_status_check.sql
```

`cargo sqlx prepare` must be re-run after applying these against whatever DB `cargo sqlx
prepare` was last run against, if that DB is the one being caught up here — the repo's own
`.sqlx/` cache was already regenerated against a schema that includes 048/049, so this only
matters if you're re-preparing locally, not for shared DB application itself.

Verify:

```bash
psql "$SHARED" -c "select column_name from information_schema.columns
  where table_name='calendar_events' and column_name in
  ('assignee_user_id', 'created_by_user_id', 'task_status');"   -- expect 3 rows
```

## Follow-on: migrations 053/057 (client notifications)

`053_notifications.sql` creates the `notifications` table (backing the client notification bell);
`057_notification_types_drop_check.sql` then drops its `notif_type` CHECK constraint, because the
value set grew to six and every future type would otherwise need its own migration — see 057's
header for why that CHECK was a liability rather than a safety net (an unlisted value rolls back the
approval/booking it was attached to, since `create_notification` is not fire-and-forget).

Both are non-destructive: 053 is a new table, 057 only drops a constraint (a DROP validates
nothing, so it cannot fail on existing rows). Apply in order:

```bash
pg_dump -Fc "$SHARED" > shared_auto_db_backup_$(date +%Y%m%d_%H%M)_pre053.dump
psql "$SHARED" -v ON_ERROR_STOP=1 -f db/migrations/053_notifications.sql
psql "$SHARED" -v ON_ERROR_STOP=1 -f db/migrations/057_notification_types_drop_check.sql
```

Note 053's own header says "LOCAL TEST DB ONLY FOR NOW" — that caveat is now lifted, since the
backend/frontend plumbing it was waiting on has shipped.

`cargo sqlx prepare` must be re-run after applying these if this is the DB you prepare against:
`decline_booking` gained a `RETURNING client_id` and `add_booked_slot`'s lawyer probe gained `npub`.

Verify:

```bash
psql "$SHARED" -c "\d public.notifications"   -- expect the table, and NO notif_type CHECK
```

## Follow-on: migrations 068/069 (host group roster + Nostr badge outbox)

`068_host_group_roster_state.sql` creates `public.host_group_roster_state` (a singleton
bookkeeping table, seeded with its one `id = 1` row); `069_account_badges_nostr_outbox.sql` adds
the `account_badges.nostr_delivery_status`/`_attempts`/`_last_attempt_at`/`_next_attempt_at`/
`_last_error` columns backing the new Nostr badge outbox worker
(`services::nostr_badge_outbox`). Both were missing on shared even though shared was otherwise
caught up through 067 (its `nip58_*` columns were already present) — without them, `cargo check`
against shared fails with "relation does not exist" / "column does not exist" errors in
`nostr_roster.rs`, `api/host_group_roster.rs`, `nostr_badge.rs`, and `nostr_badge_outbox.rs`
(cascading into "type annotations needed" on the affected `query_as!` calls). No source-code
change was needed — only the schema catch-up.

Both are **additive and non-destructive** (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT
EXISTS`, a guarded `ADD CONSTRAINT`, and a backfill `UPDATE` that only touches badges that
already had `nostr_event_id` set) — no rows are dropped or altered destructively, unlike
022/045.

```bash
pg_dump -Fc "$SHARED" > shared_auto_db_backup_$(date +%Y%m%d_%H%M)_pre068.dump
psql "$SHARED" -v ON_ERROR_STOP=1 -f db/migrations/068_host_group_roster_state.sql
psql "$SHARED" -v ON_ERROR_STOP=1 -f db/migrations/069_account_badges_nostr_outbox.sql
```

`cargo sqlx prepare` must be re-run after applying these — the queries in `nostr_badge.rs` /
`nostr_badge_outbox.rs` / `nostr_roster.rs` / `api/host_group_roster.rs` depend on the new
table/columns.

Verify:

```bash
psql "$SHARED" -c "select to_regclass('public.host_group_roster_state');"
psql "$SHARED" -c "select count(*) from public.host_group_roster_state;"  -- expect 1 (singleton seed row)
psql "$SHARED" -c "select column_name from information_schema.columns
  where table_name='account_badges' and (column_name like 'nostr_delivery%'
  or column_name like 'nostr_%_at' or column_name = 'nostr_last_error') order by column_name;"
  -- expect 5 rows: nostr_delivery_attempts, nostr_delivery_status, nostr_last_attempt_at,
  -- nostr_last_error, nostr_next_attempt_at
```

## Notes

- **`.sqlx/` needs no regeneration** *for the 008–014 set*. The offline cache was built against the
  local DB, which already has this schema, so `SQLX_OFFLINE=true cargo check` continues to pass.
  (No queries changed there.) **022 is different** — it changes column nullability that
  `query_as`/`query!` call sites depend on, so `cargo sqlx prepare` must be re-run after applying it.
- **`webrtc/db/dump.sql` (CI seed) is a separate task.** Per `webrtc/db/INSTRUCTIONS.md`, refresh it by
  re-`pg_dump`-ing shared *after* this catch-up, if/when the CI seed needs to reflect the new tables.
- **`webrtc/db/006_attorney_confirmed.sql`** lives in the secondary `webrtc/db/` set rather than the
  canonical `db/migrations/` series — a pre-existing inconsistency, left as-is per scope. It is still
  the source of truth for `lawyer_time_slots.attorney_confirmed`.

## Follow-on: migrations 059/064/065/066 — APPLIED 2026-09-11

Shared was at ~062 and missing four things, which left three features dead against it:

| Migration | What was broken without it |
|---|---|
| `059_screening_submission_form_data.sql` | `api/screening.rs`'s `SUBMISSION_COLUMNS` selects `s.form_data`, so **every screening endpoint 500'd** — `column s.form_data does not exist`. |
| `064_counsel_referrals.sql` | `/api/referrals` 500'd — `relation "referrals" does not exist`. Invisible in the UI because `useLawyerNotifications` uses `Promise.allSettled`. |
| `065_audit_log_session_and_attachment_categories.sql` | `audit_logs.category` CHECK lacked `attachment`, and `log_event` is fire-and-forget, so every chat-attachment audit event was **silently discarded**. |
| `066_session_documents.sql` | Consultation document upload 500'd on INSERT. |

All four are additive (`ADD COLUMN IF NOT EXISTS` / `CREATE TABLE IF NOT EXISTS`) and safe to
re-run. Applied in `sort -V` order, verified after: the three failing queries above now succeed.

**Before applying 065, check the live data.** It drops and re-adds the CHECK with a full literal
list, so it fails if any stored category falls outside it. At apply time shared held only
`auth` (138), `account_admin` (114), `badge` (7), `session` (5) — all covered. Re-check rather
than assume; this constraint has been broken three times already.

```sql
-- pre-flight
SELECT category, count(*) FROM audit_logs GROUP BY 1 ORDER BY 2 DESC;
-- the constraint as it stood before 065, should it need restoring by hand
CHECK (category IN ('auth','account_admin','ticket','sla','badge','session','other'))
```

**Nothing applies these automatically.** The backend has no `sqlx::migrate!`, CI replays
`db/migrations/` only onto its own throwaway Postgres, and compose mounts `dump.sql` into fresh
containers only. Merging a PR never touches shared — it is manual, every time.
