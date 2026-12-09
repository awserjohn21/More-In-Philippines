#!/usr/bin/env bash
#
# Offline tests for check-migrations.sh's one case that needs no Docker: a repository without
# db/migrations (More-In-Philippines, whose copy leaves them out) has nothing to check.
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
  mkdir -p "$T/repo/webrtc/db"
  echo "-- dump" >"$T/repo/webrtc/db/dump.sql"
  git -C "$T/repo" add -A && git -C "$T/repo" commit -q -m first
  # No docker on PATH: a check that got past the skip would fail on it.
  mkdir -p "$T/bin"
  for tool in git bash cat grep sed awk dirname basename mktemp find xargs sort; do
    ln -s "$(command -v "$tool")" "$T/bin/$tool"
  done
}

run() { (cd "$T/repo" && PATH="$T/bin" bash "$SCRIPT" "$@") >"$T/out" 2>&1; }

t_no_migrations_folder_passes_on_the_working_tree() {
  run || { fail "exit $?: $(cat "$T/out")"; return; }
  grep -q "nothing to check" "$T/out" || fail "$(cat "$T/out")"
}

t_no_migrations_folder_passes_on_a_ref() {
  run main HEAD || { fail "exit $?: $(cat "$T/out")"; return; }
  grep -q "nothing to check" "$T/out" || fail "$(cat "$T/out")"
}

t_a_migrations_folder_is_still_checked() {
  mkdir -p "$T/repo/db/migrations" && echo "SELECT 1;" >"$T/repo/db/migrations/001_first.sql"
  run && { fail "passed without docker: $(cat "$T/out")"; return; }
  ! grep -q "nothing to check" "$T/out" || fail "skipped: $(cat "$T/out")"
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
