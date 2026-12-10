#!/usr/bin/env bash
#
# Offline tests for check-migrations.sh's non-Docker guards: missing db/migrations fails loudly,
# and a base branch without db/migrations (PH before migrations returned) still reaches check 3.
#
# Usage:
#   bash webrtc/scripts/tests/check-migrations.test.sh [name-filter]

set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../check-migrations.sh"
ROOT_TMP="${TMPDIR:-/tmp}"
PASS=0
FAIL=0

fail() { echo "    $*"; return 1; }

setup_test() {
  export GIT_CONFIG_GLOBAL="$T/gitconfig" GIT_CONFIG_NOSYSTEM=1
  git config --global init.defaultBranch main
  git config --global user.name tester
  git config --global user.email tester@example.invalid
  git init -q "$T/repo"
  mkdir -p "$T/repo/webrtc/db" "$T/repo/webrtc/ci/ngit/db" \
    "$T/repo/webrtc/postman/collections" "$T/repo/webrtc/ci/ngit/postman/collections"
  echo "-- dump" >"$T/repo/webrtc/db/dump.sql"
  cp "$T/repo/webrtc/db/dump.sql" "$T/repo/webrtc/ci/ngit/db/dump.sql"
  echo "{}" >"$T/repo/webrtc/postman/collections/auth.json"
  cp "$T/repo/webrtc/postman/collections/auth.json" "$T/repo/webrtc/ci/ngit/postman/collections/auth.json"
  git -C "$T/repo" add -A && git -C "$T/repo" commit -q -m first
  # No docker on PATH: a check that gets past the offline guards fails on docker.
  mkdir -p "$T/bin"
  for tool in git bash cat grep sed awk dirname basename mktemp find xargs sort comm diff python3; do
    ln -s "$(command -v "$tool")" "$T/bin/$tool"
  done
}

run() { (cd "$T/repo" && PATH="$T/bin" bash "$SCRIPT" "$@") >"$T/out" 2>&1; }

t_no_migrations_folder_fails_on_the_working_tree() {
  run main && { fail "passed without db/migrations: $(cat "$T/out")"; return; }
  grep -q "db/migrations is missing" "$T/out" || fail "$(cat "$T/out")"
}

t_no_migrations_folder_fails_on_a_ref() {
  run main HEAD && { fail "passed without db/migrations: $(cat "$T/out")"; return; }
  grep -q "db/migrations is missing" "$T/out" || fail "$(cat "$T/out")"
}

t_a_base_without_migrations_does_not_fail_before_check_3() {
  mkdir -p "$T/repo/db/migrations" && echo "SELECT 1;" >"$T/repo/db/migrations/001_first.sql"
  run main && { fail "passed without docker: $(cat "$T/out")"; return; }
  grep -q "new: 001_first.sql" "$T/out" || fail "stopped before listing new migrations: $(cat "$T/out")"
}

run_tests() {
  local t
  for t in $(declare -F | awk '{print $3}' | grep '^t_'); do
    [[ -z "${1:-}" || "$t" == *"$1"* ]] || continue
    T="$(mktemp -d "$ROOT_TMP/check-migrations-test.XXXXXXXX")"
    if (setup_test >"$T/why" 2>&1 && "$t" >"$T/why" 2>&1); then
      PASS=$((PASS + 1)); echo "PASS $t"
    else
      FAIL=$((FAIL + 1)); echo "FAIL $t"; cat "$T/why"
    fi
    rm -rf -- "$T"
  done
  echo "$PASS passed, $FAIL failed"
  [[ "$FAIL" == 0 ]]
}

run_tests "${1:-}"
