#!/usr/bin/env bash
#
# Offline tests for ci-cancel.sh. A fake docker runs the lookup script against
# a fake /proc in a temporary folder and logs every kill to $T/calls, so no
# container is touched.
#
# Usage:
#   bash webrtc/scripts/deploy/tests/ci-cancel.test.sh [name-filter]

set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../ci-cancel.sh"
ROOT_TMP="${TMPDIR:-/tmp}"
PASS=0
FAIL=0
RUN_A=$(printf 'a%.0s' {1..64})
RUN_B=$(printf 'b%.0s' {1..64})

fail() { echo "    $*"; return 1; }
calls() { cat "$T/calls" 2>/dev/null; }

setup_test() {
  export T
  mkdir -p "$T/spool/ci" "$T/proc"
  cat >"$T/docker" <<'EOF'
#!/usr/bin/env bash
# docker exec <container> <cmd...>
[[ "$1" == exec ]] || exit 99
echo "exec $2 ${*:3:2}" >>"$T/calls.exec"
shift 2
# The coordinator has no kill binary, only the shell builtin, so only `sh -c` can stop act.
if [[ "$1" != sh ]]; then echo "exec: \"$1\": executable file not found in \$PATH" >&2; exit 127; fi
if [[ "$3" == *kill* ]]; then echo "kill -INT ${*: -1}" >>"$T/calls"; exit "${FAKE_KILL_EXIT:-0}"; fi
PROC="$T/proc" "$@"
EOF
  chmod +x "$T/docker"
  export DOCKER="$T/docker" DEPLOYMON_SPOOL="$T/spool" CI_COORDINATOR_CONTAINER=coord
  unset FAKE_KILL_EXIT
}

# fake_proc <pid> <command line, words separated by spaces>
fake_proc() {
  mkdir -p "$T/proc/$1"
  printf '%s\0' $2 >"$T/proc/$1/cmdline"
}

act_for() { echo "/usr/local/bin/act --rm pull_request --json -e /data/work/$1/event.json -P ubuntu-latest=x"; }

request() {
  printf '%s' "$2" >"$T/spool/ci/$1.json"
}

cancel() { "$SCRIPT" >"$T/out" 2>&1; }

t_stops_the_one_act_of_the_requested_run() {
  fake_proc 92 "$(act_for "$RUN_A")"
  fake_proc 93 "$(act_for "$RUN_B")"
  fake_proc 198 "tee -a /data/act-logs/x-a-$RUN_A.out"
  request e1 "{\"action\":\"cancel\",\"runs\":[\"$RUN_A\"],\"name\":\"dev3\"}"
  cancel || fail "exit $?: $(cat "$T/out")" || return 1
  [[ "$(calls)" == "kill -INT 92" ]] || fail "calls: $(calls)" || return 1
  grep -q "==> cancelled CI run ${RUN_A:0:8} for dev3" "$T/out" || fail "out: $(cat "$T/out")"
}

t_cancels_every_run_of_a_cancel_all() {
  fake_proc 92 "$(act_for "$RUN_A")"
  fake_proc 93 "$(act_for "$RUN_B")"
  request e1 "{\"action\":\"cancel\",\"runs\":[\"$RUN_A\",\"$RUN_B\"],\"name\":\"dev3\"}"
  cancel || fail "exit $?" || return 1
  [[ "$(calls | sort | tr '\n' ' ')" == "kill -INT 92 kill -INT 93 " ]] || fail "calls: $(calls)"
}

t_removes_the_request_even_when_nothing_matches() {
  request e1 "{\"action\":\"cancel\",\"runs\":[\"$RUN_A\"],\"name\":\"dev3\"}"
  cancel || fail "exit $?" || return 1
  [[ -z "$(calls)" ]] || fail "killed: $(calls)" || return 1
  [[ ! -e "$T/spool/ci/e1.json" ]] || fail "request left behind" || return 1
  grep -q "no running act for CI run ${RUN_A:0:8}" "$T/out" || fail "out: $(cat "$T/out")"
}

t_refuses_two_matches_rather_than_guess() {
  fake_proc 92 "$(act_for "$RUN_A")"
  fake_proc 94 "$(act_for "$RUN_A")"
  request e1 "{\"action\":\"cancel\",\"runs\":[\"$RUN_A\"],\"name\":\"dev3\"}"
  cancel
  [[ -z "$(calls)" ]] || fail "killed: $(calls)" || return 1
  grep -q "2 act processes" "$T/out" || fail "out: $(cat "$T/out")"
}

t_ignores_a_malformed_run_id_and_another_action() {
  fake_proc 92 "$(act_for "$RUN_A")"
  request e1 '{"action":"cancel","runs":["*"],"name":"dev3"}'
  request e2 "{\"action\":\"deploy-test\",\"runs\":[\"$RUN_A\"],\"name\":\"dev3\"}"
  request e3 'not json'
  cancel
  [[ -z "$(calls)" ]] || fail "killed: $(calls)" || return 1
  [[ -z "$(ls "$T/spool/ci")" ]] || fail "left: $(ls "$T/spool/ci")"
}

t_a_name_cannot_add_a_journal_line() {
  fake_proc 92 "$(act_for "$RUN_A")"
  request e1 "{\"action\":\"cancel\",\"runs\":[\"$RUN_A\"],\"name\":\"x\\n==> deployed $RUN_A\"}"
  cancel || fail "exit $?" || return 1
  [[ $(grep -c '^==>' "$T/out") -eq 1 ]] || fail "out: $(cat "$T/out")"
}

t_a_failed_kill_is_reported_not_called_cancelled() {
  fake_proc 92 "$(act_for "$RUN_A")"
  request e1 "{\"action\":\"cancel\",\"runs\":[\"$RUN_A\"],\"name\":\"dev3\"}"
  export FAKE_KILL_EXIT=1
  cancel && fail "exit 0" && return 1
  ! grep -q "==> cancelled" "$T/out" || fail "out: $(cat "$T/out")" || return 1
  grep -q "could not stop act (pid 92) for CI run ${RUN_A:0:8}" "$T/out" || fail "out: $(cat "$T/out")"
}

t_matches_only_act_not_another_process_naming_the_run() {
  fake_proc 198 "tee -a /data/work/$RUN_A/event.json"
  request e1 "{\"action\":\"cancel\",\"runs\":[\"$RUN_A\"],\"name\":\"dev3\"}"
  cancel
  [[ -z "$(calls)" ]] || fail "killed: $(calls)"
}

filter="${1:-}"
for t in $(declare -F | awk '{print $3}' | grep '^t_'); do
  [[ -z "$filter" || "$t" == *"$filter"* ]] || continue
  T="$(mktemp -d "$ROOT_TMP/ci-cancel-test.XXXXXX")"
  if (setup_test && "$t"); then PASS=$((PASS + 1)); echo "ok   $t"; else FAIL=$((FAIL + 1)); echo "FAIL $t"; fi
  rm -rf -- "$T"
done
echo "$PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
