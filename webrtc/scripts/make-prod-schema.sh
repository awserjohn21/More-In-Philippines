#!/usr/bin/env bash
# Generates db/prod-schema.sql: the database a NEW production server starts from. Schema only, no
# test accounts or test data, plus the few reference rows the app needs to run, plus a
# `deploy_migrations` table that already lists every migration the schema contains.
#
# Why not just load db/dump.sql on production: dump.sql is the CI/test snapshot and carries test
# users, rooms, bookings, messages, uploads and refresh tokens. And why the pre-filled
# deploy_migrations: on a fresh database that table would start empty, so the first deploy's
# deploy-migrate.sh would try to re-apply all ~70 migrations on top of a schema that already has
# them (several of which can't be re-run -- see NOT_REPLAYABLE below).
#
# How: in a throwaway postgres:16 container (never the dev or shared database), load dump.sql,
# then replay every db/migrations/*.sql in the same order deploy-migrate.sh uses, so the output
# holds every migration even if a dump.sql mirror was missed. The script then prints how the
# final schema differs from dump.sql alone: no diff means dump.sql was already complete; any diff
# is a migration dump.sql lacks (it IS in the output, because the replay ran). Any replay failure
# stops the script.
#
# Postgres reads the output only when it initialises an EMPTY volume (docker-compose.deploy.yaml's
# DB_INIT_FILE), so it never touches an existing database. It can't go stale in a harmful way
# either: a migration added after this file was generated isn't listed in its deploy_migrations,
# so the first deploy applies it like any other. Regenerate whenever convenient.
#
# Usage (from anywhere): bash webrtc/scripts/make-prod-schema.sh
# Needs: Docker. Takes about a minute.
set -euo pipefail
cd "$(dirname "$0")/.." # webrtc/

MIGRATIONS=../db/migrations
OUT=db/prod-schema.sql
NAME="autodrafter-prod-schema-$$"

# Migrations that cannot be replayed on top of dump.sql, and why. They are NOT RUN at all rather
# than attempted: 008, 022 and 024 open and commit their own transactions, so attempting one
# commits its first half before the error (024 would resurrect an index that 036 replaced). All
# are old and were undone or superseded by later ones, and dump.sql already holds their end state.
declare -A NOT_REPLAYABLE=(
  [007_tech_admin_tickets.sql]="ticket board columns, dropped by 045 (Tech Admin removal)"
  [008_calendar_events.sql]="one-off data split that only applied to rows of its day"
  [013_persona_tab_permissions.sql]="seeds tech_admin rows, a role 045 removed from the CHECK"
  [019_badge_tab_permission.sql]="seeds tech_admin rows, a role 045 removed from the CHECK"
  [021_tab_permissions_authoritative.sql]="seeds tech_admin rows, a role 045 removed from the CHECK"
  [022_account_deletion_integrity.sql]="touches ticket board columns dropped by 045"
  [024_user_activity_timestamps.sql]="seeds tech_admin rows, a role 045 removed from the CHECK"
  [036_lawyer_cleanup_scan_index_v2.sql]="its index names is_tech_admin, a column 045 dropped"
)

docker run -d --rm --name "$NAME" -e POSTGRES_USER=test_user -e POSTGRES_PASSWORD=throwaway \
  -e POSTGRES_DB=autodrafter postgres:16 > /dev/null

psql_db() { docker exec -i "$NAME" psql -U test_user -d autodrafter -v ON_ERROR_STOP=1 -q "$@"; }
# `\restrict`/`\unrestrict` carry a random key per dump, so they're stripped before comparing.
schema_text() {
  docker exec "$NAME" pg_dump -U test_user -d autodrafter --schema-only --no-owner \
    --exclude-table=public._sqlx_migrations | grep -v '^\\\(un\)\?restrict '
}
WORK=$(mktemp -d)
trap 'docker rm -f -v "$NAME" > /dev/null 2>&1 || true; rm -rf "$WORK"' EXIT

echo "==> starting a throwaway postgres:16"
for _ in $(seq 1 60); do
  docker exec "$NAME" pg_isready -U test_user -d autodrafter -q 2> /dev/null && break
  sleep 1
done
sleep 2 # the entrypoint restarts the server once after init

echo "==> loading db/dump.sql"
psql_db < db/dump.sql > /dev/null
schema_text > "$WORK/dump-only.sql"

echo "==> replaying migrations in deploy-migrate.sh's order"
count=0
for f in $(ls "$MIGRATIONS"/*.sql | sort -V); do
  name=$(basename "$f")
  count=$((count + 1))
  if [ -n "${NOT_REPLAYABLE[$name]:-}" ]; then
    echo "    not replayed: $name (${NOT_REPLAYABLE[$name]})"
    continue
  fi
  # One transaction per file, like deploy-migrate.sh -- except CONCURRENTLY, which Postgres
  # refuses inside a transaction (036). Such a file runs statement by statement instead.
  single=(-1)
  grep -qiE '\bCONCURRENTLY\b' "$f" && single=()
  if ! err=$(psql_db "${single[@]}" < "$f" 2>&1 > /dev/null); then
    echo "!!! $name failed to replay:" >&2
    echo "$err" | grep -m3 -E 'ERROR|DETAIL' >&2 || echo "$err" | tail -3 >&2
    exit 1
  fi
done
echo "    $count migration files"

schema_text > "$WORK/replayed.sql"
if diff -q "$WORK/dump-only.sql" "$WORK/replayed.sql" > /dev/null; then
  echo "    schema after the replay is identical to db/dump.sql's: dump.sql was complete"
else
  echo "    NOTE: the replay changed the schema, so db/dump.sql lacks these (they ARE in the output):"
  diff -u "$WORK/dump-only.sql" "$WORK/replayed.sql" | grep -E '^[-+][^-+]' | sed 's/^/      /' || true
fi

echo "==> writing $OUT"
{
  cat << EOF
-- db/prod-schema.sql -- GENERATED by scripts/make-prod-schema.sh. Do not edit by hand.
--
-- The starting database for a NEW production server: db/dump.sql's schema with every migration
-- up to $(ls "$MIGRATIONS"/*.sql | sort -V | tail -n 1 | xargs basename) replayed, no test data, the reference rows the app needs,
-- and deploy_migrations pre-filled. Loaded by Postgres only when it initialises an empty volume
-- (DB_INIT_FILE=prod-schema.sql in that server's .env.deploy). No account is created here,
-- not even a Super Admin: that is added separately once the server is up.

EOF
  # _sqlx_migrations is a dead leftover of an abandoned sqlx workflow (see CLAUDE.md); nothing reads it.
  docker exec "$NAME" pg_dump -U test_user -d autodrafter --schema-only --no-owner --no-privileges \
    --exclude-table=public._sqlx_migrations

  cat << 'EOF'

-- ---------------------------------------------------------------------------------------------
-- Reference rows (not test data): the app assumes these exist.
-- ---------------------------------------------------------------------------------------------

EOF
  # The dashboard permissions matrix (a real authorization source, migration 021): copied as the
  # migrations left it. A row for a tab key the code no longer knows (e.g. the removed
  # `certifications`) is harmless: the code ignores keys outside VALID_TAB_KEYS.
  docker exec "$NAME" pg_dump -U test_user -d autodrafter --data-only --no-owner --inserts \
    --table=public.persona_tab_permissions | grep '^INSERT INTO'

  cat << 'EOF'

-- Single-row settings tables: the exact default rows their own migrations insert (038, 047, 068,
-- 070), NOT the test snapshot's copies, which can hold a test GitHub token, published event ids,
-- or a test user as updated_by.
INSERT INTO public.lawyer_cleanup_worker_config (id, enabled) VALUES (1, false) ON CONFLICT (id) DO NOTHING;
INSERT INTO public.host_github_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
INSERT INTO public.host_group_roster_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
INSERT INTO public.host_org_directory_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------------------------
-- deploy_migrations, pre-filled: this schema already contains every migration below, so the
-- first deploy's deploy-migrate.sh applies only files added after this was generated.
-- Same definition as deploy-migrate.sh creates.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.deploy_migrations (
  filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
EOF
  for f in $(ls "$MIGRATIONS"/*.sql | sort -V); do
    echo "INSERT INTO public.deploy_migrations (filename) VALUES ('$(basename "$f")');"
  done
} > "$OUT"

echo "==> done: $OUT ($(wc -c < "$OUT") bytes)"
