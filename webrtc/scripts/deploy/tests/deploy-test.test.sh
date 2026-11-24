#!/usr/bin/env bash
#
# Offline tests for deploy-test.sh. gcloud, docker and ngit are fakes on PATH
# that log every call (with the impersonated account they saw) to $T/calls,
# and a bare repository in a temporary folder stands in for gitworkshop, so
# nothing reaches Google Cloud, a registry, a relay or the test server.
#
# Usage:
#   bash webrtc/scripts/deploy/tests/deploy-test.test.sh [name-filter]

set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../deploy-test.sh"
REPO_ROOT="$(cd "$HERE/../../../.." && pwd)"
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
    done
    exit 0 ;;
  "storage cat")
    [[ -n "${FAKE_PUBLISHED:-}" ]] || exit 1
    printf '{"ad_sha": "%s"}\n' "$FAKE_PUBLISHED" ;;
esac
exit 0
EOF
  cat >"$T/bin/docker" <<'EOF'
#!/usr/bin/env bash
echo "docker $* | as=${CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT:-}" >>"$T/calls"
[[ "$1" == build ]] && exit "${FAKE_BUILD_EXIT:-0}"
exit 0
EOF
  cat >"$T/bin/ngit" <<'EOF'
#!/usr/bin/env bash
echo "ngit $* | as=${CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT:-} | in=$PWD" >>"$T/calls"
exit "${FAKE_CI_EXIT:-0}"
EOF
  chmod +x "$T/bin/"*
}

put() { mkdir -p "$(dirname "$1/$2")" && printf '%s\n' "$3" >"$1/$2"; }
commit_all() { git -C "$1" add -A && git -C "$1" commit -q -m "${2:-c$RANDOM}"; }

# gitworkshop as a bare repository: main has two commits, `side` one more that
# never reached main. The fixture's bundle and chunker scripts stand in for the
# real ones, which the deploy runs from the commit it deploys.
make_gitworkshop() {
  git init -q "$T/work"
  put "$T/work" webrtc/scripts/make-deploy-bundle.sh 'echo bundle >"$1"; echo "bundle $*" >>"$T/calls"'
  put "$T/work" webrtc/scripts/chunker.sh 'mkdir -p "$1"; echo j >"$1/chunk.json"; echo b >"$1/chunk.bin"
printf "BIN_SHA256=b\nBIN_BYTES=2\nSHA256=s\nBYTES=2\nFORMAT_VERSION=1\nCHUNKS=1\n" >"$1/meta.env"
echo "chunker $*" >>"$T/calls"'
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
    CHUNK_BUCKET=test-bucket DEPLOY_RETRY_SLEEP=0 DEPLOY_ENV_FILE="$T/deploy.env"
  unset CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT DEPLOY_AS_SELF FAKE_TOKEN_EXIT FAKE_CI_EXIT FAKE_BUILD_EXIT \
    FAKE_ROLL_EXITS FAKE_PUBLISHED GITWORKSHOP_CACHE TEAM_REPO
}

deploy() { "$SCRIPT" --repo "$T/gw.git" "$@" >"$T/out" 2>&1; }

nothing_shipped() {
  if calls | grep -qE '^docker (build|push)|^gcloud compute|^gcloud storage cp'; then
    fail "shipped something after refusing: $(calls)"
  fi
}

t_refuses_without_gcp_project() {
  unset GCP_PROJECT
  if deploy --no-chunks "$MAIN"; then fail "deployed with no project"; return; fi
  grep -q "GCP_PROJECT" "$T/out" || { fail "$(cat "$T/out")"; return; }
  if called '^gcloud'; then fail "called gcloud before refusing: $(calls)"; fi
}

t_refuses_without_chunk_bucket() {
  unset CHUNK_BUCKET
  if deploy "$MAIN"; then fail "deployed with no chunk bucket"; return; fi
  grep -q "CHUNK_BUCKET" "$T/out" || { fail "$(cat "$T/out")"; return; }
  if called '^gcloud'; then fail "called gcloud before refusing: $(calls)"; fi
}

t_no_chunks_needs_no_chunk_bucket() {
  unset CHUNK_BUCKET
  deploy --no-chunks "$MAIN" || fail "$(cat "$T/out")"
}

t_refuses_without_repo() {
  if "$SCRIPT" --no-chunks "$MAIN" >"$T/out" 2>&1; then fail "deployed with no repository"; return; fi
  grep -q "TEAM_REPO" "$T/out" || { fail "$(cat "$T/out")"; return; }
  if called '^gcloud'; then fail "called gcloud before refusing: $(calls)"; fi
}

t_takes_the_repo_from_the_settings_file() {
  echo "TEAM_REPO=$T/gw.git" >"$DEPLOY_ENV_FILE"
  "$SCRIPT" --no-chunks "$MAIN" >"$T/out" 2>&1 || fail "$(cat "$T/out")"
}

t_reads_the_settings_file() {
  unset GCP_PROJECT
  echo "GCP_PROJECT=file-project" >"$DEPLOY_ENV_FILE"
  deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  called "--project=file-project" || fail "$(calls)"
}

t_reads_deploy_env_beside_the_scripts() {
  unset GCP_PROJECT DEPLOY_ENV_FILE
  mkdir -p "$T/deploy"
  cp "$SCRIPT" "$(dirname "$SCRIPT")/deploy-lib.sh" "$T/deploy/"
  echo "GCP_PROJECT=beside-project" >"$T/deploy/deploy.env"
  "$T/deploy/deploy-test.sh" --repo "$T/gw.git" --no-chunks "$MAIN" >"$T/out" 2>&1 || { fail "$(cat "$T/out")"; return; }
  called "--project=beside-project" || fail "$(calls)"
}

t_a_setting_in_the_shell_beats_the_file() {
  echo "GCP_PROJECT=file-project" >"$DEPLOY_ENV_FILE"
  deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  if called "file-project"; then fail "used the file over the shell: $(calls)"; return; fi
  called "--project=test-project" || fail "$(calls)"
}

t_the_settings_file_is_read_never_run() {
  unset GCP_PROJECT
  # shellcheck disable=SC2016 # the $( ) must reach the file unexpanded
  printf '# a comment\n\nGCP_PROJECT="quoted-project"\nX=$(touch %s/ran)\n' "$T" >"$DEPLOY_ENV_FILE"
  deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  [[ ! -e "$T/ran" ]] || { fail "ran a command from the settings file"; return; }
  called "--project=quoted-project" || fail "quotes not stripped: $(calls)"
}

t_refuses_an_argument_that_is_not_a_commit_id() {
  if deploy --no-chunks main; then fail "accepted a branch name"; return; fi
  grep -q "commit id" "$T/out" || { fail "$(cat "$T/out")"; return; }
  nothing_shipped
}

t_refuses_a_commit_gitworkshop_does_not_have() {
  if deploy --no-chunks 0123456789abcdef0123456789abcdef01234567; then fail "deployed an unknown commit"; return; fi
  grep -q "not on gitworkshop" "$T/out" || { fail "$(cat "$T/out")"; return; }
  nothing_shipped
}

t_refuses_a_commit_not_on_main() {
  if deploy --no-chunks "$SIDE"; then fail "deployed a commit that never reached main"; return; fi
  grep -q "not on main" "$T/out" || { fail "$(cat "$T/out")"; return; }
  nothing_shipped
}

t_refuses_a_commit_whose_ci_is_not_green() {
  if FAKE_CI_EXIT=1 deploy --no-chunks "$MAIN"; then fail "deployed a commit CI did not pass"; return; fi
  called "ngit ci status $MAIN --require-ci-trust maintainer-directed" || { fail "$(calls)"; return; }
  nothing_shipped
}

# The watcher waits on this code and tries again later; any other failure
# it records, so a broken commit is not deployed over and over.
t_ci_not_green_exits_with_its_own_code() {
  local status=0
  FAKE_CI_EXIT=1 deploy --no-chunks "$MAIN" || status=$?
  [[ $status == 3 ]] || fail "exit $status: $(cat "$T/out")"
}

# The deploy monitor's "Deploy even if CI isn't green" box.
t_skip_ci_deploys_without_asking_ngit() {
  FAKE_CI_EXIT=1 deploy --no-chunks --skip-ci "$MAIN" || { fail "exit $?: $(cat "$T/out")"; return; }
  ! called "ngit ci status" || { fail "asked ngit: $(calls)"; return; }
  grep -q "^==> skipping the CI check (asked by hand)" "$T/out" || fail "$(cat "$T/out")"
}

t_skip_ci_still_refuses_a_commit_not_on_main() {
  if deploy --no-chunks --skip-ci "$SIDE"; then fail "deployed a commit that never reached main"; return; fi
  nothing_shipped
}

t_other_refusals_do_not_use_the_ci_code() {
  local status=0
  deploy --no-chunks "$SIDE" || status=$?
  [[ $status != 0 && $status != 3 ]] || fail "exit $status"
}

# auto-deploy-test.sh keeps a mirror so a run with nothing new downloads almost nothing.
t_a_cache_is_filled_and_then_fetched_into() {
  GITWORKSHOP_CACHE="$T/cache" deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  git -C "$T/cache" rev-parse -q --verify "$MAIN^{commit}" >/dev/null || { fail "no mirror at $T/cache"; return; }
  put "$T/work" webrtc/src/app.ts "four"
  commit_all "$T/work" four
  git -C "$T/work" push -q "$T/gw.git" main
  local next
  next=$(git -C "$T/work" rev-parse HEAD)
  GITWORKSHOP_CACHE="$T/cache" deploy --no-chunks "$next" || { fail "the mirror missed the new commit: $(cat "$T/out")"; return; }
  called "deploy-roll.sh $next" || fail "$(calls)"
}

t_a_cache_drops_what_gitworkshop_dropped() {
  GITWORKSHOP_CACHE="$T/cache" deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  git -C "$T/gw.git" branch -D -q side
  GITWORKSHOP_CACHE="$T/cache" deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  ! git -C "$T/cache" rev-parse -q --verify refs/heads/side >/dev/null || fail "side is still in the mirror"
}

t_without_a_cache_nothing_is_kept() {
  deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  [[ ! -e "$T/cache" ]] || fail "made a mirror"
}

# auto-deploy-test.sh tries a commit again on 4: nothing reached the server yet.
t_a_failed_build_exits_4() {
  local status=0
  FAKE_BUILD_EXIT=1 deploy --no-chunks "$MAIN" || status=$?
  [[ $status == 4 ]] || fail "exit $status: $(cat "$T/out")"
}

t_a_failed_clone_exits_4() {
  local status=0
  "$SCRIPT" --repo "$T/missing.git" --no-chunks "$MAIN" >"$T/out" 2>&1 || status=$?
  [[ $status == 4 ]] || fail "exit $status: $(cat "$T/out")"
}

t_an_ssh_that_never_reached_the_vm_exits_4() {
  local status=0
  FAKE_ROLL_EXITS="255" deploy --no-chunks "$MAIN" || status=$?
  [[ $(count 'deploy-roll.sh') == 3 ]] || { fail "$(calls)"; return; }
  [[ $status == 4 ]] || fail "exit $status: $(cat "$T/out")"
}

t_a_failed_roll_does_not_exit_4() {
  local status=0
  FAKE_ROLL_EXITS="1" deploy --no-chunks "$MAIN" || status=$?
  [[ $status != 0 && $status != 4 ]] || fail "exit $status: $(cat "$T/out")"
}

# On the mini PC the key is test-deployer itself: there is nobody to borrow.
t_deploy_as_self_borrows_no_account() {
  DEPLOY_AS_SELF=1 deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  local borrowed
  borrowed=$(calls | grep 'as=[^ |]' || true)
  [[ -z "$borrowed" ]] || { fail "impersonated: $borrowed"; return; }
  called "^docker push $AR/backend:$MAIN " || fail "$(calls)"
}

t_reads_ci_inside_a_clone_of_gitworkshop() {
  deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  local dir
  dir=$(calls | sed -n 's/^ngit .* | in=//p')
  [[ -n "$dir" && "$dir" != "$PWD" ]] || { fail "ngit ran in '$dir'"; return; }
  [[ ! -e "$dir" ]] || fail "the clone $dir was left behind"
}

t_refuses_when_the_google_sign_in_has_expired() {
  if FAKE_TOKEN_EXIT=1 deploy --no-chunks "$MAIN"; then fail "deployed without a sign-in"; return; fi
  grep -q "gcloud auth login" "$T/out" || { fail "$(cat "$T/out")"; return; }
  nothing_shipped
}

t_checks_the_sign_in_as_yourself_not_as_cd_deployer() {
  deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  calls | grep -q "^gcloud auth print-access-token | as=$" || fail "$(calls)"
}

t_deploys_a_green_commit_on_main() {
  deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  local img
  for img in backend web yjs peerjs; do
    called "^docker push $AR/$img:$MAIN | as=$SA$" || { fail "no push of $img as $SA: $(calls)"; return; }
  done
  [[ $(count '^docker push') == 4 ]] || { fail "$(calls)"; return; }
  called "^gcloud auth configure-docker registry.example.invalid --quiet | as=$SA$" || { fail "$(calls)"; return; }
  called "deploy-roll.sh $MAIN ${MAIN:0:7} .*| as=$SA$" || fail "$(calls)"
}

t_an_earlier_commit_on_main_can_be_deployed() {
  deploy --no-chunks "${OLD:0:12}" || { fail "$(cat "$T/out")"; return; }
  called "^docker push $AR/backend:$OLD " || fail "not tagged with the full commit id: $(calls)"
}

t_builds_each_image_from_the_commit_being_deployed() {
  deploy --no-chunks "$OLD" || { fail "$(cat "$T/out")"; return; }
  called "^docker build .*-f webrtc/Dockerfile.backend .*-t $AR/backend:$OLD webrtc " || { fail "$(calls)"; return; }
  called "^docker build .*-f webrtc/Dockerfile.frontend .*-t $AR/web:$OLD webrtc " || { fail "$(calls)"; return; }
  called "^docker build .*-f webrtc/Dockerfile.node-services .*-t $AR/yjs:$OLD -t $AR/peerjs:$OLD webrtc " || fail "$(calls)"
}

t_the_release_label_is_the_last_release_tag() {
  git -C "$T/work" tag v1.2.0 "$OLD"
  git -C "$T/work" push -q "$T/gw.git" v1.2.0
  deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  called "deploy-roll.sh $MAIN v1.2.0-1-g${MAIN:0:7} " || { fail "$(calls)"; return; }
  called "^docker build .*--build-arg VITE_APP_VERSION=v1.2.0-1-g${MAIN:0:7} " || fail "$(calls)"
}

# The web image bakes its URLs in at build time, so a build argument that
# differs from GitHub's deploy job ships a different app.
t_web_build_args_match_github_deploy() {
  deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  local want got
  want=$(python3 -I -B - "$REPO_ROOT/.github/workflows/ci.yaml" "${MAIN:0:7}" <<'PY'
import re, sys, yaml
steps = yaml.safe_load(open(sys.argv[1]))["jobs"]["deploy"]["steps"]
web = next(s for s in steps if s.get("name") == "Build and push web")
for line in web["with"]["build-args"].splitlines():
    line = line.strip()
    if not line or line.startswith("#"):
        continue
    line = re.sub(r"\$\{\{ vars\.\w+ \|\| '([^']*)' \}\}", r"\1", line)
    line = line.replace("${{ env.APP_VERSION }}", sys.argv[2])
    print(line)
PY
)
  got=$(calls | grep "^docker build .*Dockerfile.frontend" | grep -o -- '--build-arg [^ ]*' | cut -d' ' -f2)
  [[ -n "$want" && "$want" == "$got" ]] || fail "GitHub's: $want / this script's: $got"
}

t_a_failed_build_pushes_nothing() {
  if FAKE_BUILD_EXIT=1 deploy --no-chunks "$MAIN"; then fail "carried on after a failed build"; return; fi
  if called '^docker push' || called '^gcloud compute'; then fail "$(calls)"; fi
}

t_ships_the_bundle_of_the_commit_being_deployed() {
  deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  called "^bundle .*deploy-$MAIN.tgz test" || { fail "$(calls)"; return; }
  called "^gcloud compute scp .*deploy-$MAIN.tgz test-vm:/tmp/ .*--zone=test-zone --tunnel-through-iap" || fail "$(calls)"
}

# A maintainer's gcloud may have no default project; GitHub's sign-in action set one.
t_every_vm_call_names_the_project() {
  deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  local missing
  missing=$(calls | grep '^gcloud compute' | grep -v -- '--project=test-project' || true)
  [[ $(count '^gcloud compute') -ge 4 && -z "$missing" ]] || fail "without --project: $missing"
}

t_a_refused_ssh_login_is_retried() {
  FAKE_ROLL_EXITS="255 0" deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  [[ $(count 'deploy-roll.sh') == 2 ]] || fail "$(calls)"
}

t_a_failed_roll_is_not_run_again() {
  if FAKE_ROLL_EXITS="1" deploy --no-chunks "$MAIN"; then fail "reported success"; return; fi
  [[ $(count 'deploy-roll.sh') == 1 ]] || fail "$(calls)"
}

t_the_roll_runs_under_the_vm_lock() {
  deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  called "sudo flock /opt/autodrafter/.deploy.lock bash /opt/autodrafter/scripts/deploy-roll.sh $MAIN" || fail "$(calls)"
}

t_local_images_are_removed_afterwards_even_on_failure() {
  FAKE_ROLL_EXITS="1" deploy --no-chunks "$MAIN"
  local img
  for img in backend web yjs peerjs; do
    called "^docker rmi .*$AR/$img:$MAIN" || { fail "$img left behind: $(calls)"; return; }
  done
}

t_no_chunks_uploads_nothing() {
  deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  if called '^gcloud storage' || called '^chunker'; then fail "$(calls)"; fi
}

t_chunks_are_uploaded_and_latest_written_last() {
  deploy "$MAIN" || { fail "$(cat "$T/out")"; return; }
  called "^gcloud storage cp --no-clobber .*chunk.json gs://test-bucket/chunk/$MAIN/chunk.json | as=$SA$" || { fail "$(calls)"; return; }
  called "^gcloud storage cp --no-clobber .*chunk.bin gs://test-bucket/chunk/$MAIN/chunk.bin " || { fail "$(calls)"; return; }
  calls | grep '^gcloud storage cp' | tail -1 | grep -q "gs://test-bucket/chunk/latest.json" || fail "$(calls)"
}

t_chunks_are_skipped_when_the_chunked_source_is_unchanged() {
  git -C "$T/work" checkout -q main
  put "$T/work" README.md "docs only"
  commit_all "$T/work" docs
  local docs
  docs=$(git -C "$T/work" rev-parse HEAD)
  git -C "$T/work" push -q "$T/gw.git" main
  FAKE_PUBLISHED="$MAIN" deploy "$docs" || { fail "$(cat "$T/out")"; return; }
  if called '^chunker' || called '^gcloud storage cp'; then fail "$(calls)"; fi
}

t_chunks_are_published_when_the_chunked_source_changed() {
  FAKE_PUBLISHED="$OLD" deploy "$MAIN" || { fail "$(cat "$T/out")"; return; }
  called '^chunker' || fail "$(calls)"
}

t_chunks_wait_for_a_successful_roll() {
  FAKE_ROLL_EXITS="1" deploy "$MAIN"
  if called '^chunker' || called '^gcloud storage cp'; then fail "$(calls)"; fi
}

t_a_tunnel_lost_mid_roll_is_not_run_again() {
  if FAKE_ROLL_EXITS="drop 0" deploy --no-chunks "$MAIN"; then fail "reported success"; return; fi
  [[ $(grep -c 'deploy-roll.sh' "$T/calls") == 1 ]] || { fail "ran deploy-roll.sh again: $(calls)"; return; }
  grep -q "check the VM" "$T/out" || fail "$(cat "$T/out")"
}

run_tests() {
  local t
  for t in $(declare -F | awk '{print $3}' | grep '^t_'); do
    [[ -z "${1:-}" || "$t" == *"$1"* ]] || continue
    T="$(mktemp -d "$ROOT_TMP/deploy-test.XXXXXXXX")"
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
