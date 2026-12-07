#!/usr/bin/env bash
#
# Offline tests for manual-deploy-test.sh. A bare repository in a temporary
# folder stands in for gitworkshop, and a fake deploy-test.sh logs each call
# to $T/calls and exits with $FAKE_DEPLOY_EXIT, so nothing is built or sent.
#
# Usage:
#   bash webrtc/scripts/deploy/tests/manual-deploy-test.test.sh [name-filter]

set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../manual-deploy-test.sh"
ROOT_TMP="${TMPDIR:-/tmp}"
PASS=0
FAIL=0

fail() { echo "    $*"; return 1; }
calls() { cat "$T/calls" 2>/dev/null; }

setup_test() {
  export T
  export GIT_CONFIG_GLOBAL="$T/gitconfig" GIT_CONFIG_NOSYSTEM=1
  git config --global init.defaultBranch main
  git config --global user.name tester
  git config --global user.email tester@example.invalid
  git init -q "$T/work"
  echo one >"$T/work/f" && git -C "$T/work" add f && git -C "$T/work" commit -q -m one
  FIRST=$(git -C "$T/work" rev-parse HEAD)
  echo two >"$T/work/f" && git -C "$T/work" commit -qam two
  HEAD_SHA=$(git -C "$T/work" rev-parse HEAD)
  git init -q --bare "$T/gw.git"
  git -C "$T/work" push -q "$T/gw.git" main
  cat >"$T/fake-deploy" <<'EOF'
#!/usr/bin/env bash
echo "deploy $* | as_self=${DEPLOY_AS_SELF:-}" >>"$T/calls"
exit "${FAKE_DEPLOY_EXIT:-0}"
EOF
  chmod +x "$T/fake-deploy"
  mkdir -p "$T/spool/deploy"
  export AUTODEPLOY_DEPLOY_CMD="$T/fake-deploy" AUTODEPLOY_STATE="$T/state" DEPLOYMON_SPOOL="$T/spool" MANUAL_LOCK_WAIT=1 \
    DEPLOY_ENV_FILE="$T/deploy.env"
  unset FAKE_DEPLOY_EXIT TEAM_REPO
}

request() {
  printf '{"action":"deploy-test","sha":"%s","name":"%s"}' "$2" "${3:-dev3}" >"$T/spool/deploy/$1.json"
}

deploy() { "$SCRIPT" --repo "$T/gw.git" >"$T/out" 2>&1; }

t_refuses_without_repo() {
  request e1 "$FIRST"
  if "$SCRIPT" >"$T/out" 2>&1; then fail "reported success with no repository"; return; fi
  grep -q "TEAM_REPO" "$T/out" || { fail "$(cat "$T/out")"; return; }
  [[ -z "$(calls)" ]] || fail "deployed: $(calls)"
}

t_deploys_the_requested_commit_as_the_timer_would() {
  request e1 "$FIRST"
  deploy || fail "exit $?: $(cat "$T/out")" || return 1
  [[ "$(calls)" == "deploy --repo $T/gw.git --no-chunks $FIRST | as_self=1" ]] || fail "calls: $(calls)" || return 1
  grep -q "^==> deploying $FIRST by hand for dev3$" "$T/out" || fail "out: $(cat "$T/out")" || return 1
  grep -q "^==> deployed $FIRST$" "$T/out" || fail "out: $(cat "$T/out")" || return 1
  [[ ! -e "$T/spool/deploy/e1.json" ]] || fail "request left behind"
}

t_an_older_commit_does_not_mark_main_as_handled() {
  request e1 "$FIRST"
  deploy || return 1
  [[ ! -e "$T/state/deployed" ]] || fail "deployed: $(cat "$T/state/deployed")"
}

t_the_head_of_main_is_marked_handled_so_the_timer_skips_it() {
  request e1 "$HEAD_SHA"
  deploy || return 1
  [[ "$(cat "$T/state/deployed" 2>/dev/null)" == "$HEAD_SHA" ]] || fail "deployed: $(cat "$T/state/deployed" 2>/dev/null)"
}

t_takes_one_request_per_run_oldest_first() {
  request e2 "$HEAD_SHA" && touch -d '1 minute ago' "$T/spool/deploy/e2.json"
  request e1 "$FIRST"
  deploy || return 1
  [[ "$(calls)" == *"$HEAD_SHA"* ]] || fail "calls: $(calls)" || return 1
  [[ -e "$T/spool/deploy/e1.json" ]] || fail "the newer request was taken too"
}

t_a_failed_deploy_is_reported_and_not_retried() {
  export FAKE_DEPLOY_EXIT=4
  request e1 "$HEAD_SHA"
  deploy && fail "exit 0" && return 1
  grep -q "^manual-deploy-test: deploying $HEAD_SHA failed before the server was touched" "$T/out" || fail "out: $(cat "$T/out")" || return 1
  [[ ! -e "$T/spool/deploy/e1.json" && ! -e "$T/state/deployed" ]] || fail "request or record left"
}

t_red_ci_is_reported() {
  export FAKE_DEPLOY_EXIT=3
  request e1 "$HEAD_SHA"
  deploy && fail "exit 0" && return 1
  grep -q "no green CI result" "$T/out" || fail "out: $(cat "$T/out")"
}

t_waits_out_a_short_lock_then_gives_up() {
  mkdir -p "$T/state"
  request e1 "$HEAD_SHA"
  flock "$T/state/lock" sleep 3 &
  sleep 0.2
  deploy && fail "exit 0" && return 1
  wait
  [[ -z "$(calls)" ]] || fail "deployed under someone else's lock" || return 1
  grep -q "another deploy is running" "$T/out" || fail "out: $(cat "$T/out")"
}

t_refuses_a_malformed_commit_or_another_action() {
  request e1 "not-a-sha"
  printf '{"action":"cancel","sha":"%s"}' "$HEAD_SHA" >"$T/spool/deploy/e2.json"
  deploy; deploy
  [[ -z "$(calls)" ]] || fail "calls: $(calls)" || return 1
  [[ -z "$(ls "$T/spool/deploy")" ]] || fail "left: $(ls "$T/spool/deploy")"
}

t_a_name_cannot_add_a_journal_line() {
  request e1 "$FIRST" 'x\n==> deployed '"$HEAD_SHA"
  deploy || return 1
  [[ $(grep -c "^==> deployed" "$T/out") -eq 1 ]] || fail "out: $(cat "$T/out")"
}

t_skip_ci_true_passes_the_flag() {
  printf '{"action":"deploy-test","sha":"%s","name":"dev3","skip_ci":true}' "$FIRST" >"$T/spool/deploy/e1.json"
  deploy || fail "exit $?: $(cat "$T/out")" || return 1
  [[ "$(calls)" == "deploy --repo $T/gw.git --no-chunks --skip-ci $FIRST | as_self=1" ]] || fail "calls: $(calls)" || return 1
  grep -q "^==> deploying $FIRST by hand for dev3, CI check skipped$" "$T/out" || fail "out: $(cat "$T/out")"
}

t_anything_but_true_keeps_the_ci_check() {
  printf '{"action":"deploy-test","sha":"%s","name":"dev3","skip_ci":"yes"}' "$FIRST" >"$T/spool/deploy/e1.json"
  deploy || return 1
  [[ "$(calls)" != *--skip-ci* ]] || fail "calls: $(calls)"
}

t_nothing_to_do_is_quiet_success() {
  deploy || fail "exit $?" || return 1
  [[ -z "$(calls)" ]] || fail "calls: $(calls)"
}

filter="${1:-}"
for t in $(declare -F | awk '{print $3}' | grep '^t_'); do
  [[ -z "$filter" || "$t" == *"$filter"* ]] || continue
  T="$(mktemp -d "$ROOT_TMP/manual-deploy-test.XXXXXX")"
  if (setup_test >"$T/why" 2>&1 && "$t" >>"$T/why" 2>&1); then
    PASS=$((PASS + 1)); echo "ok   $t"
  else
    FAIL=$((FAIL + 1)); echo "FAIL $t"; cat "$T/why"
  fi
  rm -rf -- "$T"
done
echo "$PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
