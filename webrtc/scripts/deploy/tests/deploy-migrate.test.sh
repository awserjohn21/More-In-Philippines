#!/usr/bin/env bash
#
# Offline tests for deploy-migrate.sh: it applies the migrations of the server folder it sits in
# (the folder above scripts/), skips the ones deploy_migrations already lists, and records each
# one it applies. docker is a fake on PATH that plays psql; nothing touches a real database.
#
# Usage:
#   bash webrtc/scripts/deploy/tests/deploy-migrate.test.sh [name-filter]

set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../../deploy-migrate.sh"
ROOT_TMP="${TMPDIR:-/tmp}"
PASS=0
FAIL=0

fail() { echo "    $*"; return 1; }

# FAKE_APPLIED: filenames the fake database already lists in deploy_migrations.
make_fakes() {
  mkdir -p "$T/bin"
  cat >"$T/bin/docker" <<'EOF'
#!/usr/bin/env bash
args=" $* "
if [[ "$args" == *" --single-transaction "* ]]; then
  cat >>"$T/applied-sql"
  exit 0
fi
if [[ "$args" == *"SELECT 1 FROM deploy_migrations WHERE filename = '"* ]]; then
  name=${args#*filename = \'}
  name=${name%%\'*}
  grep -qxF "$name" <<<"${FAKE_APPLIED:-}" && echo 1
fi
exit 0
EOF
  chmod +x "$T/bin/docker"
}

make_server_dir() {
  mkdir -p "$T/srv/scripts" "$T/srv/db/migrations"
  cp "$SCRIPT" "$T/srv/scripts/deploy-migrate.sh"
  echo "SELECT 'one';" >"$T/srv/db/migrations/001_one.sql"
  echo "SELECT 'two';" >"$T/srv/db/migrations/002_two.sql"
}

run_migrate() {
  OUT=$(cd / && PATH="$T/bin:$PATH" T="$T" FAKE_APPLIED="${1:-}" bash "$T/srv/scripts/deploy-migrate.sh" 2>&1)
  STATUS=$?
}

test_applies_the_migrations_of_its_own_server_folder() {
  run_migrate ""
  [[ $STATUS -eq 0 ]] || fail "expected success, got $STATUS: $OUT" || return 1
  grep -q "SELECT 'one'" "$T/applied-sql" && grep -q "SELECT 'two'" "$T/applied-sql" ||
    fail "not every migration was applied: $(cat "$T/applied-sql" 2>/dev/null)"
}

test_skips_a_migration_already_recorded_and_records_the_new_one() {
  run_migrate "001_one.sql"
  [[ $STATUS -eq 0 ]] || fail "expected success, got $STATUS: $OUT" || return 1
  ! grep -q "SELECT 'one'" "$T/applied-sql" || fail "re-applied 001_one.sql" || return 1
  grep -q "INSERT INTO deploy_migrations (filename) VALUES ('002_two.sql')" "$T/applied-sql" ||
    fail "002_two.sql was not recorded"
}

run_test() {
  local name="$1"
  [[ -z "${FILTER:-}" || "$name" == *"$FILTER"* ]] || return 0
  T="$(mktemp -d "$ROOT_TMP/deploy-migrate-test.XXXXXXXX")"
  export T
  make_fakes
  make_server_dir
  if "$name"; then
    echo "ok   $name"
    PASS=$((PASS + 1))
  else
    echo "FAIL $name"
    FAIL=$((FAIL + 1))
  fi
  rm -rf -- "$T"
}

FILTER="${1:-}"
for name in $(declare -F | awk '{print $3}' | grep '^test_'); do run_test "$name"; done
echo "$PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
