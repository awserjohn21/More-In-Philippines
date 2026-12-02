#!/usr/bin/env bash
#
# Offline tests for auto-deploy-test.sh. A bare repository in a temporary
# folder stands in for gitworkshop, and a fake deploy-test.sh logs each call
# to $T/calls and exits with $FAKE_DEPLOY_EXIT, so nothing is built or sent.
#
# Usage:
#   bash webrtc/scripts/deploy/tests/auto-deploy-test.test.sh [name-filter]

set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../auto-deploy-test.sh"
ROOT_TMP="${TMPDIR:-/tmp}"
PASS=0
FAIL=0

fail() { echo "    $*"; return 1; }
calls() { cat "$T/calls" 2>/dev/null; }
count() { local n; n=$(calls | grep -c -- "$1"); echo "$n"; }

setup_test() {
  export T
  export GIT_CONFIG_GLOBAL="$T/gitconfig" GIT_CONFIG_NOSYSTEM=1
  git config --global init.defaultBranch main
  git config --global user.name tester
  git config --global user.email tester@example.invalid
  git init -q "$T/work"
  echo one >"$T/work/f" && git -C "$T/work" add f && git -C "$T/work" commit -q -m one
  FIRST=$(git -C "$T/work" rev-parse HEAD)
  git init -q --bare "$T/gw.git"
  git -C "$T/work" push -q "$T/gw.git" main
  cat >"$T/fake-deploy" <<'EOF'
#!/usr/bin/env bash
echo "deploy $* | cache=${GITWORKSHOP_CACHE:-} | as_self=${DEPLOY_AS_SELF:-}" >>"$T/calls"
exit "${FAKE_DEPLOY_EXIT:-0}"
EOF
  chmod +x "$T/fake-deploy"
  export AUTODEPLOY_DEPLOY_CMD="$T/fake-deploy" AUTODEPLOY_STATE="$T/state" DEPLOY_ENV_FILE="$T/deploy.env"
  unset FAKE_DEPLOY_EXIT DEPLOY_AS_SELF AUTODEPLOY_MAX_TRIES GITWORKSHOP_CACHE TEAM_REPO
}

new_commit() {
  echo "$RANDOM" >"$T/work/f" && git -C "$T/work" commit -qam next
  git -C "$T/work" push -q "$T/gw.git" main
  git -C "$T/work" rev-parse HEAD
}

watch() { "$SCRIPT" --repo "$T/gw.git" >"$T/out" 2>&1; }

t_refuses_without_repo() {
  if "$SCRIPT" >"$T/out" 2>&1; then fail "reported success with no repository"; return; fi
  grep -q "TEAM_REPO" "$T/out" || { fail "$(cat "$T/out")"; return; }
  [[ -z "$(calls)" ]] || fail "deployed: $(calls)"
}

t_deploys_the_head_of_main_once() {
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count "^deploy --repo $T/gw.git --no-chunks $FIRST ") == 1 ]] || { fail "$(calls)"; return; }
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count '^deploy') == 1 ]] || fail "deployed the same commit again: $(calls)"
}

t_runs_the_deploy_as_the_deploy_account_itself() {
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count "as_self=1$") == 1 ]] || fail "$(calls)"
}

t_the_deploy_keeps_a_mirror_in_the_state_folder() {
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count "| cache=$T/state/mirror |") == 1 ]] || fail "$(calls)"
}

t_a_new_commit_on_main_is_deployed() {
  watch
  local next
  next=$(new_commit)
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count "^deploy .* $next ") == 1 ]] || fail "$(calls)"
}

t_waits_while_ci_is_not_green() {
  FAKE_DEPLOY_EXIT=3 watch || { fail "waiting for CI is not a failure: $(cat "$T/out")"; return; }
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count "^deploy .* $FIRST ") == 2 ]] || fail "not tried again once CI could be green: $(calls)"
}

t_a_failed_deploy_is_not_retried() {
  if FAKE_DEPLOY_EXIT=1 watch; then fail "reported success"; return; fi
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count '^deploy') == 1 ]] || fail "retried a failed commit: $(calls)"
}

# deploy-test.sh's 4: the server was never touched (a clone, a push or an ssh login failed).
t_a_failure_before_the_server_is_touched_is_tried_again() {
  if FAKE_DEPLOY_EXIT=4 watch; then fail "reported success"; return; fi
  grep -q "try 1 of 3" "$T/out" || { fail "$(cat "$T/out")"; return; }
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count "^deploy .* $FIRST ") == 2 ]] || fail "not tried again: $(calls)"
}

t_gives_up_on_a_commit_after_max_tries() {
  local i
  for i in 1 2 3; do
    if FAKE_DEPLOY_EXIT=4 watch; then fail "try $i reported success"; return; fi
  done
  grep -q "gave up" "$T/out" || { fail "$(cat "$T/out")"; return; }
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count '^deploy') == 3 ]] || fail "tried more than 3 times: $(calls)"
}

t_max_tries_can_be_set() {
  AUTODEPLOY_MAX_TRIES=1 FAKE_DEPLOY_EXIT=4 watch
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count '^deploy') == 1 ]] || fail "$(calls)"
}

t_each_commit_gets_its_own_tries() {
  export AUTODEPLOY_MAX_TRIES=2
  FAKE_DEPLOY_EXIT=4 watch
  local next
  next=$(new_commit)
  if FAKE_DEPLOY_EXIT=4 watch; then fail "reported success"; return; fi
  grep -q "try 1 of 2" "$T/out" || fail "$(cat "$T/out")"
}

t_a_new_commit_after_a_failure_is_deployed() {
  FAKE_DEPLOY_EXIT=1 watch
  local next
  next=$(new_commit)
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count "^deploy .* $next ") == 1 ]] || fail "$(calls)"
}

t_skips_while_another_run_holds_the_lock() {
  mkdir -p "$T/state"
  exec 9>"$T/state/lock"
  flock 9
  watch || { exec 9>&-; fail "$(cat "$T/out")"; return; }
  exec 9>&-
  [[ $(count '^deploy') == 0 ]] || fail "ran beside another run: $(calls)"
}

t_an_unreachable_repository_fails_and_records_nothing() {
  if "$SCRIPT" --repo "$T/missing.git" >"$T/out" 2>&1; then fail "reported success"; return; fi
  [[ $(count '^deploy') == 0 ]] || { fail "$(calls)"; return; }
  [[ ! -s "$T/state/deployed" ]] || fail "recorded: $(cat "$T/state/deployed")"
}

run_tests() {
  local t
  for t in $(declare -F | awk '{print $3}' | grep '^t_'); do
    [[ -z "${1:-}" || "$t" == *"$1"* ]] || continue
    T="$(mktemp -d "$ROOT_TMP/auto-deploy-test.XXXXXXXX")"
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
