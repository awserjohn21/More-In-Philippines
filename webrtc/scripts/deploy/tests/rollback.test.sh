#!/usr/bin/env bash
#
# Offline tests for rollback.sh. gcloud, docker and ngit are fakes on PATH
# that log every call (with the impersonated account they saw) to $T/calls,
# and a bare repository in a temporary folder stands in for gitworkshop, so
# nothing reaches Google Cloud, a registry, a relay or the test server.
#
# Usage:
#   bash webrtc/scripts/deploy/tests/rollback.test.sh [name-filter]

set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../rollback.sh"
ROOT_TMP="${TMPDIR:-/tmp}"
AR="registry.example.invalid/project/repo"
SA="cd-deployer@project.iam.gserviceaccount.example"
PASS=0
FAIL=0

fail() { echo "    $*"; return 1; }
calls() { cat "$T/calls" 2>/dev/null; }
called() { calls | grep -q -- "$1"; }
count() { calls | grep -c -- "$1"; }

# Every fake logs "<tool> <args> | as=<impersonated account>".
make_fakes() {
  mkdir -p "$T/bin"
  cat >"$T/bin/gcloud" <<'EOF'
#!/usr/bin/env bash
echo "gcloud $* | as=${CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT:-}" >>"$T/calls"
case "$1 $2" in
  "auth print-access-token") exit "${FAKE_TOKEN_EXIT:-0}" ;;
  "artifacts docker")
    [[ -n "${FAKE_MISSING:-}" && "$5" == */"$FAKE_MISSING":* ]] && exit 1
    exit 0 ;;
  "compute ssh")
    for a in "$@"; do
      if [[ "$a" == *deploy-roll.sh* ]]; then
        codes=(${FAKE_ROLL_EXITS:-0})
        n=$(grep -c 'deploy-roll.sh' "$T/calls")
        code="${codes[$((n - 1))]:-${codes[-1]}}"
        # 255: ssh never reached the VM. drop: the tunnel was lost after it had.
        [[ "$code" == 255 ]] || sed -n 's/^echo \([^;]*\);.*/\1/p' <<<"$a"
        [[ "$code" == drop ]] && exit 255
        exit "$code"
      fi
      if [[ "$a" == true ]]; then
        codes=(${FAKE_LOGIN_EXITS:-0})
        n=$(grep -c -- '--command true' "$T/calls")
        exit "${codes[$((n - 1))]:-${codes[-1]}}"
      fi
    done
    exit 0 ;;
esac
exit 0
EOF
  printf '#!/usr/bin/env bash\necho "docker $*" >>"$T/calls"\n' >"$T/bin/docker"
  printf '#!/usr/bin/env bash\necho "ngit $*" >>"$T/calls"\n' >"$T/bin/ngit"
  chmod +x "$T/bin/"*
}

put() { mkdir -p "$(dirname "$1/$2")" && printf '%s\n' "$3" >"$1/$2"; }
commit_all() { git -C "$1" add -A && git -C "$1" commit -q -m "${2:-c$RANDOM}"; }

# gitworkshop as a bare repository: main has two commits, `side` one more that
# never reached main.
make_gitworkshop() {
  git init -q "$T/work"
  put "$T/work" webrtc/src/app.ts "one"
  commit_all "$T/work" one
  OLD=$(git -C "$T/work" rev-parse HEAD)
  put "$T/work" webrtc/src/app.ts "two"
  commit_all "$T/work" two
  MAIN=$(git -C "$T/work" rev-parse HEAD)
  git -C "$T/work" checkout -qb side
  put "$T/work" webrtc/src/app.ts "three"
  commit_all "$T/work" three
  SIDE=$(git -C "$T/work" rev-parse HEAD)
  git -C "$T/work" checkout -q main
  git init -q --bare "$T/gw.git"
  git -C "$T/work" push -q "$T/gw.git" main side
}

setup_test() {
  export T
  export GIT_CONFIG_GLOBAL="$T/gitconfig" GIT_CONFIG_NOSYSTEM=1
  git config --global init.defaultBranch main
  git config --global user.name tester
  git config --global user.email tester@example.invalid
  make_fakes
  make_gitworkshop
  export PATH="$T/bin:$PATH" AR_HOST="$AR" GCP_DEPLOY_SA="$SA" GCP_PROJECT=test-project VM_NAME=test-vm VM_ZONE=test-zone \
    DEPLOY_RETRY_SLEEP=0 TMPDIR="$T/tmp" DEPLOY_ENV_FILE="$T/deploy.env"
  mkdir -p "$T/tmp"
  unset CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT FAKE_TOKEN_EXIT FAKE_MISSING FAKE_ROLL_EXITS FAKE_LOGIN_EXITS TEAM_REPO
}

rollback() { "$SCRIPT" --repo "$T/gw.git" "$@" >"$T/out" 2>&1; }

server_untouched() {
  if called '^gcloud compute'; then fail "touched the server after refusing: $(calls)"; fi
}

t_refuses_without_vm_settings() {
  unset VM_NAME VM_ZONE
  if rollback "$MAIN"; then fail "rolled back with no VM"; return; fi
  grep -q "VM_NAME" "$T/out" || { fail "$(cat "$T/out")"; return; }
  if called '^gcloud'; then fail "called gcloud before refusing: $(calls)"; fi
}

t_refuses_without_repo() {
  if "$SCRIPT" "$MAIN" >"$T/out" 2>&1; then fail "rolled back with no repository"; return; fi
  grep -q "TEAM_REPO" "$T/out" || { fail "$(cat "$T/out")"; return; }
  if called '^gcloud'; then fail "called gcloud before refusing: $(calls)"; fi
}

t_refuses_an_argument_that_is_not_a_commit_id() {
  if rollback main; then fail "accepted a branch name"; return; fi
  grep -q "commit id" "$T/out" || { fail "$(cat "$T/out")"; return; }
  server_untouched
}

t_refuses_a_commit_gitworkshop_does_not_have() {
  if rollback 0123456789abcdef0123456789abcdef01234567; then fail "rolled to an unknown commit"; return; fi
  grep -q "not on gitworkshop" "$T/out" || { fail "$(cat "$T/out")"; return; }
  server_untouched
}

t_refuses_a_commit_not_on_main() {
  if rollback "$SIDE"; then fail "rolled to a commit that never reached main"; return; fi
  grep -q "not on main" "$T/out" || { fail "$(cat "$T/out")"; return; }
  server_untouched
}

t_refuses_when_the_google_sign_in_has_expired() {
  if FAKE_TOKEN_EXIT=1 rollback "$OLD"; then fail "rolled without a sign-in"; return; fi
  grep -q "gcloud auth login" "$T/out" || { fail "$(cat "$T/out")"; return; }
  server_untouched
}

t_checks_the_sign_in_as_yourself_not_as_cd_deployer() {
  rollback "$OLD" || { fail "$(cat "$T/out")"; return; }
  calls | grep -q "^gcloud auth print-access-token | as=$" || fail "$(calls)"
}

t_refuses_when_any_image_is_no_longer_in_the_registry() {
  local img
  for img in backend web yjs peerjs; do
    : >"$T/calls"
    if FAKE_MISSING="$img" rollback "$OLD"; then fail "rolled with $img missing"; return; fi
    grep -q "$AR/$img:$OLD" "$T/out" || { fail "$(cat "$T/out")"; return; }
    server_untouched || return
  done
}

t_checks_all_four_images_as_cd_deployer() {
  rollback "$OLD" || { fail "$(cat "$T/out")"; return; }
  local img
  for img in backend web yjs peerjs; do
    called "^gcloud artifacts docker images describe $AR/$img:$OLD .*| as=$SA$" || { fail "$img: $(calls)"; return; }
  done
}

t_rolls_the_server_to_an_earlier_commit_on_main() {
  rollback "$OLD" || { fail "$(cat "$T/out")"; return; }
  called "sudo flock /opt/autodrafter/.deploy.lock bash /opt/autodrafter/scripts/deploy-roll.sh $OLD ${OLD:0:7} .*| as=$SA$" || fail "$(calls)"
}

t_a_short_commit_id_rolls_to_the_full_one() {
  rollback "${OLD:0:12}" || { fail "$(cat "$T/out")"; return; }
  called "deploy-roll.sh $OLD " || { fail "$(calls)"; return; }
  called "images describe $AR/backend:$OLD " || fail "$(calls)"
}

t_the_release_label_is_the_last_release_tag() {
  git -C "$T/work" tag v1.2.0 "$OLD"
  git -C "$T/work" push -q "$T/gw.git" v1.2.0
  rollback "$MAIN" || { fail "$(cat "$T/out")"; return; }
  called "deploy-roll.sh $MAIN v1.2.0-1-g${MAIN:0:7} " || fail "$(calls)"
}

# The images are already built and the server keeps its newest deploy files,
# as .github/workflows/rollback.yaml does; nor does a rollback wait on CI.
t_builds_ships_and_asks_ci_nothing() {
  rollback "$OLD" || { fail "$(cat "$T/out")"; return; }
  if called '^docker' || called '^ngit' || called '^gcloud compute scp' || called '^gcloud storage'; then fail "$(calls)"; fi
}

# A maintainer's gcloud may have no default project; GitHub's sign-in action set one.
t_every_google_call_names_the_project() {
  rollback "$OLD" || { fail "$(cat "$T/out")"; return; }
  local missing
  missing=$(calls | grep -E '^gcloud (compute|artifacts)' | grep -v -- '--project=test-project' || true)
  [[ $(count '^gcloud compute') -ge 2 && -z "$missing" ]] || fail "without --project: $missing"
}

t_a_refused_ssh_login_is_retried() {
  FAKE_LOGIN_EXITS="255 0" rollback "$OLD" || { fail "$(cat "$T/out")"; return; }
  [[ $(count '--command true') == 2 ]] || fail "$(calls)"
}

t_a_login_refused_three_times_leaves_the_server_untouched() {
  if FAKE_LOGIN_EXITS="255" rollback "$OLD"; then fail "reported success"; return; fi
  if called 'deploy-roll.sh'; then fail "$(calls)"; fi
}

t_an_ssh_failure_before_the_roll_is_retried() {
  FAKE_ROLL_EXITS="255 0" rollback "$OLD" || { fail "$(cat "$T/out")"; return; }
  [[ $(count 'deploy-roll.sh') == 2 ]] || fail "$(calls)"
}

t_a_failed_roll_is_not_run_again() {
  if FAKE_ROLL_EXITS="1" rollback "$OLD"; then fail "reported success"; return; fi
  [[ $(count 'deploy-roll.sh') == 1 ]] || fail "$(calls)"
}

t_the_clone_is_removed_afterwards() {
  rollback "$OLD" || { fail "$(cat "$T/out")"; return; }
  [[ -z "$(ls -A "$T/tmp")" ]] || fail "left behind: $(ls -A "$T/tmp")"
}

t_a_tunnel_lost_mid_roll_is_not_run_again() {
  if FAKE_ROLL_EXITS="drop 0" rollback "$OLD"; then fail "reported success"; return; fi
  [[ $(grep -c 'deploy-roll.sh' "$T/calls") == 1 ]] || { fail "ran deploy-roll.sh again: $(calls)"; return; }
  grep -q "check the VM" "$T/out" || fail "$(cat "$T/out")"
}

run_tests() {
  local t
  for t in $(declare -F | awk '{print $3}' | grep '^t_'); do
    [[ -z "${1:-}" || "$t" == *"$1"* ]] || continue
    T="$(mktemp -d "$ROOT_TMP/rollback-test.XXXXXXXX")"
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
