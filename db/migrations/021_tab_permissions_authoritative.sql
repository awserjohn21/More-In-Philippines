-- Promotes persona_tab_permissions from sidebar-visibility-only data into a REAL
-- authorization source: the Rust backend now consults it directly (bounded by a
-- code-defined ceiling, see structs::tab_permissions::TAB_ELIGIBILITY /
-- authentication::tab_guard::tab_decision) for /superadmin/lawyers, /superadmin/screenings,
-- /db_api/admin/all_unavailable_slots, /api/tickets, and /api/audit_logs.
--
-- Three defensive steps, in order (order matters -- see step 3):
--
-- 1. Re-seed every (role, tab_key) pair. A missing row now means DENIED (the in-memory cache
--    only stores enabled pairs), and migration 016 (the `badge` rows) is applied by hand and
--    is not in db/migrations/SHARED_DB_CATCHUP.md's apply loop, so missing rows are a real
--    risk on some databases.
--
-- 2. Force every pair OUTSIDE the ceiling to `enabled = false`. `accounts` and
--    `tab_permissions` are super_admin-only (both are privilege delegation), so
--    tech_admin/paralegal rows for those two tabs must never read as enabled. The editor no
--    longer submits these cells at all, so a stale `true` -- seeded before the ceiling
--    existed, or set by an earlier Host click when the matrix was still visibility-only --
--    would otherwise linger forever and keep surfacing from a raw table read. `tab_decision`
--    hard-denies these regardless of the stored value; this keeps the stored data honest so a
--    direct query of the table can't misleadingly suggest otherwise.
--
-- 3. Force every super_admin row to `enabled = true`, THEN add a CHECK constraint that a
--    super_admin row can never be disabled. Must run in this order: forcing existing rows to
--    true before adding the constraint means it never fails on a DB where a super_admin cell
--    was previously disabled (only `super_admin x tab_permissions` was protected before this
--    migration).
--
-- Idempotent: safe to run on an existing auto_db.

INSERT INTO public.persona_tab_permissions (role, tab_key, enabled) VALUES
  ('super_admin', 'lawyers', true),
  ('super_admin', 'certifications', true),
  ('super_admin', 'tickets', true),
  ('super_admin', 'schedule', true),
  ('super_admin', 'techadmin_calendar', true),
  ('super_admin', 'accounts', true),
  ('super_admin', 'logs', true),
  ('super_admin', 'tab_permissions', true),
  ('super_admin', 'badge', true),
  ('tech_admin', 'lawyers', false),
  ('tech_admin', 'certifications', false),
  ('tech_admin', 'tickets', true),
  ('tech_admin', 'schedule', false),
  ('tech_admin', 'techadmin_calendar', true),
  ('tech_admin', 'accounts', false),
  ('tech_admin', 'logs', true),
  ('tech_admin', 'tab_permissions', false),
  ('tech_admin', 'badge', true),
  ('paralegal', 'lawyers', true),
  ('paralegal', 'certifications', true),
  ('paralegal', 'tickets', false),
  ('paralegal', 'schedule', true),
  ('paralegal', 'techadmin_calendar', false),
  ('paralegal', 'accounts', false),
  ('paralegal', 'logs', false),
  ('paralegal', 'tab_permissions', false),
  ('paralegal', 'badge', true)
ON CONFLICT (role, tab_key) DO NOTHING;

-- Step 2: pairs outside the ceiling are forced closed, regardless of current value.
UPDATE public.persona_tab_permissions
SET enabled = false
WHERE tab_key IN ('accounts', 'tab_permissions')
  AND role IN ('tech_admin', 'paralegal');

-- Step 3a: force every super_admin row enabled before the constraint can require it.
UPDATE public.persona_tab_permissions
SET enabled = true
WHERE role = 'super_admin';

-- Step 3b: storage-level anti-lockout, belt-and-suspenders beneath the code-level hardcode in
-- tab_decision() and the 400 rejection in update_tab_permissions(). Prevents a super_admin row
-- from ever being disabled, even by a direct psql UPDATE.
ALTER TABLE public.persona_tab_permissions
  DROP CONSTRAINT IF EXISTS persona_tab_permissions_super_admin_always_enabled;
ALTER TABLE public.persona_tab_permissions
  ADD CONSTRAINT persona_tab_permissions_super_admin_always_enabled
    CHECK (role <> 'super_admin' OR enabled);
