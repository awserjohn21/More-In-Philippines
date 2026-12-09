#!/usr/bin/env bash
#
# Offline tests for the backup step at the top of deploy-roll.sh: the wait for
# a Postgres that is still recovering from a crash. docker and sleep are fakes
# on PATH, deploy-roll.sh runs from an unchanged copy in a temporary folder (it
# works in the folder above its own, so a Standard setup server can live
# anywhere), and a stub deploy-migrate.sh exits 42 so the run stops right after
# the backup. Nothing touches a real server or database.
#
# Usage:
#   bash webrtc/scripts/deploy/tests/deploy-roll.test.sh [name-filter]

set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../../deploy-roll.sh"
ROOT_TMP="${TMPDIR:-/tmp}"
PASS=0
FAIL=0

fail() { echo "    $*"; return 1; }
calls() { cat "$T/calls" 2>/dev/null; }
called() { calls | grep -q -- "$1"; }

# FAKE_NOT_READY_COUNT: how many pg_isready calls answer "recovery mode" before one succeeds.
make_fakes() {
  mkdir -p "$T/bin"
  cat >"$T/bin/docker" <<'EOF'
#!/usr/bin/env bash
case " $* " in
  *" pg_isready "*)
    echo "pg_isready" >>"$T/calls"
    n=$(grep -c '^pg_isready$' "$T/calls")
    if [[ "$n" -le "${FAKE_NOT_READY_COUNT:-0}" ]]; then
      echo "/var/run/postgresql:5432 - rejecting connections"
      exit 2
    fi
    exit 0 ;;
  *" pg_dump "*) echo "pg_dump" >>"$T/calls"; echo "dump-bytes"; exit 0 ;;
  *" image prune "*) echo "image prune" >>"$T/calls"; exit "${FAKE_PRUNE_EXIT:-0}" ;;
  # has_routes: the fake web image has no route file, so only the site check applies.
  *" run --rm "*) exit 1 ;;
esac
exit 0
EOF
  printf '#!/usr/bin/env bash\necho "sleep $*" >>"$T/calls"\n' >"$T/bin/sleep"
  printf '#!/usr/bin/env bash\nexit "${FAKE_CURL_EXIT:-0}"\n' >"$T/bin/curl"
  chmod +x "$T/bin/"*
}

make_server_dir() {
  mkdir -p "$T/srv/scripts"
  cp "$SCRIPT" "$T/srv/scripts/deploy-roll.sh"
  printf 'exit "${FAKE_MIGRATE_EXIT:-42}"\n' >"$T/srv/scripts/deploy-migrate.sh"
  printf 'DEPLOY_DOMAIN=test.example.invalid\nAR_HOST=registry.example.invalid/p/r\n' >"$T/srv/.env.deploy"
}

run_roll() {
  OUT=$(PATH="$T/bin:$PATH" T="$T" FAKE_NOT_READY_COUNT="${1:-0}" \
    bash "$T/srv/scripts/deploy-roll.sh" abc123 2>&1)
  STATUS=$?
}

test_goes_straight_to_the_backup_when_the_database_is_up() {
  run_roll 0
  [[ $STATUS -eq 42 ]] || fail "expected to reach deploy-migrate.sh (42), got $STATUS: $OUT" || return 1
  called '^pg_dump$' || fail "no pg_dump" || return 1
  ! called '^sleep' || fail "slept although the database was ready" || return 1
  [[ -s "$T/srv/backups/pre-abc123.dump" ]] || fail "dump file missing or empty"
}

test_waits_out_a_recovering_database_then_backs_up() {
  run_roll 3
  [[ $STATUS -eq 42 ]] || fail "expected to reach deploy-migrate.sh (42), got $STATUS: $OUT" || return 1
  grep -q 'waiting for the database' <<<"$OUT" || fail "no waiting message: $OUT" || return 1
  [[ $(calls | grep -c '^sleep') -eq 3 ]] || fail "expected 3 sleeps, got: $(calls | grep -c '^sleep')" || return 1
  called '^pg_dump$' || fail "no pg_dump after the wait"
}

test_gives_up_with_a_clear_message_and_never_dumps_or_migrates() {
  run_roll 9999
  [[ $STATUS -ne 0 && $STATUS -ne 42 ]] || fail "expected a failure before the migrate step, got $STATUS" || return 1
  grep -q 'not accepting connections' <<<"$OUT" || fail "no give-up message: $OUT" || return 1
  ! called '^pg_dump$' || fail "pg_dump ran against an unready database"
}

# A whole deploy: the migrate stub succeeds, so the run goes on to roll and health-check.
run_full_deploy() {
  OUT=$(env PATH="$T/bin:$PATH" T="$T" FAKE_MIGRATE_EXIT=0 "$@" \
    bash "$T/srv/scripts/deploy-roll.sh" abc123 2>&1)
  STATUS=$?
}

test_a_good_deploy_removes_the_images_nothing_uses_any_more() {
  run_full_deploy FAKE_CURL_EXIT=0
  [[ $STATUS -eq 0 ]] || fail "expected success, got $STATUS: $OUT" || return 1
  called '^image prune$' || fail "unused images were not pruned"
}

test_a_failed_prune_does_not_fail_a_deploy_that_came_up_healthy() {
  run_full_deploy FAKE_CURL_EXIT=0 FAKE_PRUNE_EXIT=1
  [[ $STATUS -eq 0 ]] || fail "a cleanup failure failed the deploy, got $STATUS: $OUT" || return 1
  grep -q 'deployed abc123' <<<"$OUT" || fail "no deployed message: $OUT"
}

test_a_failed_deploy_keeps_the_images_it_may_need_to_roll_back_to() {
  run_full_deploy FAKE_CURL_EXIT=1
  [[ $STATUS -ne 0 ]] || fail "expected the deploy to fail" || return 1
  ! called '^image prune$' || fail "pruned images although the deploy failed"
}

run_test() {
  local name="$1"
  [[ -z "${FILTER:-}" || "$name" == *"$FILTER"* ]] || return 0
  T="$(mktemp -d "$ROOT_TMP/deploy-roll-test.XXXXXXXX")"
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
