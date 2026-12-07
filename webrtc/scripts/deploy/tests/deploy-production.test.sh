#!/usr/bin/env bash
#
# Offline tests for deploy-production.sh. gcloud, docker and ngit are fakes on
# PATH that log every call (with the impersonated account they saw) to
# $T/calls, and a bare repository in a temporary folder stands in for
# gitworkshop, so nothing reaches Google Cloud, a registry, a relay or a server.
#
# Usage:
#   bash webrtc/scripts/deploy/tests/deploy-production.test.sh [name-filter]

set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../deploy-production.sh"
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
  "storage cat")
    [[ -n "${FAKE_PUBLISHED:-}" ]] || exit 1
    printf '{"ad_sha": "%s"}\n' "$FAKE_PUBLISHED" ;;
esac
exit 0
EOF
  printf '#!/usr/bin/env bash\necho "docker $*" >>"$T/calls"\n' >"$T/bin/docker"
  printf '#!/usr/bin/env bash\necho "ngit $*" >>"$T/calls"\n' >"$T/bin/ngit"
  chmod +x "$T/bin/"*
}

put() { mkdir -p "$(dirname "$1/$2")" && printf '%s\n' "$3" >"$1/$2"; }
commit_all() { git -C "$1" add -A && git -C "$1" commit -q -m "${2:-c$RANDOM}"; }

# gitworkshop as a bare repository: PRE predates the bundle script, OLD and
# MAIN are on main, SIDE never reached main. Each commit's bundle script names
# its own commit, to show whose deploy files went to the server.
make_gitworkshop() {
  git init -q "$T/work"
  put "$T/work" webrtc/src/app.ts "zero"
  commit_all "$T/work" zero
  PRE=$(git -C "$T/work" rev-parse HEAD)
  put "$T/work" webrtc/scripts/make-deploy-bundle.sh 'echo bundle >"$1"; echo "bundle-one $*" >>"$T/calls"'
  put "$T/work" webrtc/scripts/chunker.sh 'mkdir -p "$1"; echo j >"$1/chunk.json"; echo b >"$1/chunk.bin"
printf "BIN_SHA256=b\nBIN_BYTES=2\nSHA256=s\nBYTES=2\nFORMAT_VERSION=1\nCHUNKS=1\n" >"$1/meta.env"
echo "chunker $*" >>"$T/calls"'
  put "$T/work" webrtc/src/app.ts "one"
  commit_all "$T/work" one
  OLD=$(git -C "$T/work" rev-parse HEAD)
  put "$T/work" webrtc/scripts/make-deploy-bundle.sh 'echo bundle >"$1"; echo "bundle-two $*" >>"$T/calls"'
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
  git config --global nostr.npub npub1maintainerforthetests
  make_fakes
  make_gitworkshop
  # VM_NAME / VM_ZONE are the test server's; production must never read them.
  export PATH="$T/bin:$PATH" AR_HOST="$AR" GCP_DEPLOY_SA="$SA" GCP_PROJECT=test-project \
    VM_NAME=test-vm VM_ZONE=test-zone PROD_VM_NAME=prod-vm PROD_VM_ZONE=prod-zone \
    CHUNK_BUCKET=test-bucket DEPLOY_RETRY_SLEEP=0 TMPDIR="$T/tmp" DEPLOY_ENV_FILE="$T/deploy.env"
  mkdir -p "$T/tmp"
  unset CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT FAKE_TOKEN_EXIT FAKE_MISSING FAKE_ROLL_EXITS FAKE_LOGIN_EXITS FAKE_PUBLISHED TEAM_REPO
}

# The confirmation is typed on stdin: the VM's name, unless a test says otherwise.
deploy() { printf '%s\n' "${ANSWER-prod-vm}" | "$SCRIPT" --repo "$T/gw.git" "$@" >"$T/out" 2>&1; }

server_untouched() {
  if called '^gcloud compute'; then fail "touched the server after refusing: $(calls)"; fi
}

t_refuses_an_argument_that_is_not_a_commit_id() {
  if deploy main; then fail "accepted a branch name"; return; fi
  grep -q "commit id" "$T/out" || { fail "$(cat "$T/out")"; return; }
  server_untouched
}

t_refuses_a_commit_gitworkshop_does_not_have() {
  if deploy 0123456789abcdef0123456789abcdef01234567; then fail "deployed an unknown commit"; return; fi
  grep -q "not on gitworkshop" "$T/out" || { fail "$(cat "$T/out")"; return; }
  server_untouched
}

t_refuses_a_commit_not_on_main() {
  if deploy "$SIDE"; then fail "deployed a commit that never reached main"; return; fi
  grep -q "not on main" "$T/out" || { fail "$(cat "$T/out")"; return; }
  server_untouched
}

t_refuses_a_commit_from_before_production_support() {
  if deploy "$PRE"; then fail "deployed a commit with no bundle script"; return; fi
  grep -q "make-deploy-bundle.sh" "$T/out" || { fail "$(cat "$T/out")"; return; }
  server_untouched
}

t_refuses_when_the_google_sign_in_has_expired() {
  if FAKE_TOKEN_EXIT=1 deploy "$MAIN"; then fail "deployed without a sign-in"; return; fi
  grep -q "gcloud auth login" "$T/out" || { fail "$(cat "$T/out")"; return; }
  server_untouched
}

t_checks_the_sign_in_as_yourself_not_as_cd_deployer() {
  deploy "$MAIN" || { fail "$(cat "$T/out")"; return; }
  calls | grep -q "^gcloud auth print-access-token | as=$" || fail "$(calls)"
}

t_refuses_when_any_image_is_not_in_the_registry() {
  local img
  for img in backend web yjs peerjs; do
    : >"$T/calls"
    if FAKE_MISSING="$img" deploy "$MAIN"; then fail "deployed with $img missing"; return; fi
    grep -q "$AR/$img:$MAIN" "$T/out" || { fail "$(cat "$T/out")"; return; }
    grep -q "test server first" "$T/out" || { fail "$(cat "$T/out")"; return; }
    server_untouched || return
  done
}

t_checks_all_four_images_as_cd_deployer() {
  deploy "$MAIN" || { fail "$(cat "$T/out")"; return; }
  local img
  for img in backend web yjs peerjs; do
    called "^gcloud artifacts docker images describe $AR/$img:$MAIN .*| as=$SA$" || { fail "$img: $(calls)"; return; }
  done
}

t_refuses_a_wrong_confirmation() {
  if ANSWER=yes deploy "$MAIN"; then fail "deployed on \"yes\""; return; fi
  grep -q "prod-vm" "$T/out" || { fail "$(cat "$T/out")"; return; }
  server_untouched
}

t_refuses_when_no_confirmation_is_typed() {
  if "$SCRIPT" --repo "$T/gw.git" "$MAIN" </dev/null >"$T/out" 2>&1; then fail "deployed with no answer"; return; fi
  server_untouched
}

t_the_confirmation_names_the_commit_and_its_label() {
  deploy "$MAIN" || { fail "$(cat "$T/out")"; return; }
  grep -q "$MAIN (${MAIN:0:7})" "$T/out" || fail "$(cat "$T/out")"
}

t_deploys_to_the_production_vm_never_the_test_vm() {
  deploy "$MAIN" || { fail "$(cat "$T/out")"; return; }
  if called 'test-vm' || called 'test-zone'; then fail "reached the test server: $(calls)"; return; fi
  called "^gcloud compute ssh prod-vm .*--zone=prod-zone" || fail "$(calls)"
}

t_refuses_without_production_vm_settings() {
  unset PROD_VM_NAME PROD_VM_ZONE
  if deploy "$MAIN"; then fail "deployed with no production VM"; return; fi
  grep -q "PROD_VM_NAME" "$T/out" || { fail "$(cat "$T/out")"; return; }
  if called '^gcloud'; then fail "called gcloud before refusing: $(calls)"; fi
}

t_refuses_without_ar_host() {
  unset AR_HOST
  if deploy "$MAIN"; then fail "deployed with no registry"; return; fi
  grep -q "AR_HOST" "$T/out" || { fail "$(cat "$T/out")"; return; }
  if called '^gcloud'; then fail "called gcloud before refusing: $(calls)"; fi
}

t_refuses_without_repo() {
  if printf 'prod-vm\n' | "$SCRIPT" "$MAIN" >"$T/out" 2>&1; then fail "deployed with no repository"; return; fi
  grep -q "TEAM_REPO" "$T/out" || { fail "$(cat "$T/out")"; return; }
  if called '^gcloud'; then fail "called gcloud before refusing: $(calls)"; fi
}

t_takes_production_settings_from_the_file() {
  unset PROD_VM_NAME PROD_VM_ZONE
  printf 'PROD_VM_NAME=file-vm\nPROD_VM_ZONE=file-zone\n' >"$DEPLOY_ENV_FILE"
  ANSWER=file-vm deploy "$MAIN" || { fail "$(cat "$T/out")"; return; }
  called "^gcloud compute ssh file-vm .*--zone=file-zone" || fail "$(calls)"
}

t_sends_that_commits_own_production_deploy_files() {
  deploy "$OLD" || { fail "$(cat "$T/out")"; return; }
  called "^bundle-one .*deploy-$OLD.tgz production$" || { fail "$(calls)"; return; }
  called "^gcloud compute scp .*deploy-$OLD.tgz prod-vm:/tmp/ .*| as=$SA$" || { fail "$(calls)"; return; }
  called "sudo tar xzf /tmp/deploy-$OLD.tgz" || fail "$(calls)"
}

t_rolls_production_to_the_commit() {
  deploy "$MAIN" || { fail "$(cat "$T/out")"; return; }
  called "sudo flock /opt/autodrafter/.deploy.lock bash /opt/autodrafter/scripts/deploy-roll.sh $MAIN ${MAIN:0:7} .*| as=$SA$" || fail "$(calls)"
}

t_an_older_commit_is_a_rollback() {
  deploy "${OLD:0:12}" || { fail "$(cat "$T/out")"; return; }
  called "deploy-roll.sh $OLD " || { fail "$(calls)"; return; }
  called "images describe $AR/backend:$OLD " || fail "$(calls)"
}

t_the_release_label_is_the_last_release_tag() {
  git -C "$T/work" tag v1.2.0 "$OLD"
  git -C "$T/work" push -q "$T/gw.git" v1.2.0
  deploy --no-tag "$MAIN" || { fail "$(cat "$T/out")"; return; }
  called "deploy-roll.sh $MAIN v1.2.0-1-g${MAIN:0:7} " || fail "$(calls)"
}

t_forward_deploy_bumps_patch_tag_and_labels_images() {
  git -C "$T/work" tag -a v1.2.0 -m "MoreInLaw 1.2.0" "$OLD"
  git -C "$T/work" push -q "$T/gw.git" v1.2.0
  deploy "$MAIN" || { fail "$(cat "$T/out")"; return; }
  called "deploy-roll.sh $MAIN v1.2.1 " || { fail "roll label not bumped: $(calls)"; return; }
  for image in backend web yjs peerjs; do
    called "^gcloud artifacts docker tags add $AR/$image:$MAIN $AR/$image:v1.2.1 --project=test-project --quiet | as=$SA$" ||
      { fail "missing image label for $image: $(calls)"; return; }
  done
  local tagged
  tagged=$(git -C "$T/gw.git" rev-parse -q --verify "refs/tags/v1.2.1^{commit}" 2>/dev/null || true)
  [[ "$tagged" == "$MAIN" ]] || { fail "v1.2.1 points to '$tagged', expected $MAIN"; return; }
  git -C "$T/gw.git" cat-file tag v1.2.1 | grep -q "npub1maintainerforthetests" ||
    fail "tagger not signed as npub: $(git -C "$T/gw.git" cat-file tag v1.2.1)"
}

t_already_tagged_commit_does_not_create_new_tag() {
  git -C "$T/work" tag -a v1.2.0 -m "MoreInLaw 1.2.0" "$MAIN"
  git -C "$T/work" push -q "$T/gw.git" v1.2.0
  deploy "$MAIN" || { fail "$(cat "$T/out")"; return; }
  called "deploy-roll.sh $MAIN v1.2.0 " || { fail "$(calls)"; return; }
  if called 'artifacts docker tags add'; then fail "labelled images unexpectedly: $(calls)"; return; fi
  if git -C "$T/gw.git" rev-parse -q --verify refs/tags/v1.2.1 >/dev/null 2>&1; then
    fail "created unexpected v1.2.1 tag"
  fi
}

t_rollback_to_older_commit_does_not_create_new_tag() {
  git -C "$T/work" tag -a v1.2.0 -m "MoreInLaw 1.2.0" "$MAIN"
  git -C "$T/work" push -q "$T/gw.git" v1.2.0
  deploy "$OLD" || { fail "$(cat "$T/out")"; return; }
  if called 'artifacts docker tags add'; then fail "labelled images on rollback: $(calls)"; return; fi
  if git -C "$T/gw.git" rev-parse -q --verify refs/tags/v1.2.1 >/dev/null 2>&1; then
    fail "created v1.2.1 on rollback"
  fi
}

t_no_tag_flag_skips_version_bump() {
  git -C "$T/work" tag -a v1.2.0 -m "MoreInLaw 1.2.0" "$OLD"
  git -C "$T/work" push -q "$T/gw.git" v1.2.0
  deploy --no-tag "$MAIN" || { fail "$(cat "$T/out")"; return; }
  if called 'artifacts docker tags add'; then fail "labelled images with --no-tag: $(calls)"; return; fi
  if git -C "$T/gw.git" rev-parse -q --verify refs/tags/v1.2.1 >/dev/null 2>&1; then
    fail "created v1.2.1 with --no-tag"
  fi
}

t_failed_roll_does_not_push_tag() {
  git -C "$T/work" tag -a v1.2.0 -m "MoreInLaw 1.2.0" "$OLD"
  git -C "$T/work" push -q "$T/gw.git" v1.2.0
  FAKE_ROLL_EXITS="1" deploy "$MAIN"
  if called 'artifacts docker tags add'; then fail "labelled images after failed roll: $(calls)"; return; fi
  if git -C "$T/gw.git" rev-parse -q --verify refs/tags/v1.2.1 >/dev/null 2>&1; then
    fail "pushed v1.2.1 after failed roll"
  fi
}

t_refuses_forward_tag_without_nostr_npub() {
  git -C "$T/work" tag -a v1.2.0 -m "MoreInLaw 1.2.0" "$OLD"
  git -C "$T/work" push -q "$T/gw.git" v1.2.0
  git config --global --unset nostr.npub
  if deploy "$MAIN"; then fail "deployed without nostr.npub"; return; fi
  grep -q "nostr.npub" "$T/out" || { fail "$(cat "$T/out")"; return; }
  server_untouched
}

t_no_chunks_still_bumps_version_tag() {
  git -C "$T/work" tag -a v1.2.0 -m "MoreInLaw 1.2.0" "$OLD"
  git -C "$T/work" push -q "$T/gw.git" v1.2.0
  deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  local tagged
  tagged=$(git -C "$T/gw.git" rev-parse -q --verify "refs/tags/v1.2.1^{commit}" 2>/dev/null || true)
  [[ "$tagged" == "$MAIN" ]] || fail "v1.2.1 not pushed with --no-chunks"
}

t_promotes_test_version_tag_to_production_with_same_version() {
  git -C "$T/work" tag -a v1.2.0 -m "MoreInLaw 1.2.0" "$OLD"
  git -C "$T/work" tag -a test-v1.2.3 -m "MoreInLaw 1.2.3 (test)" "$MAIN"
  git -C "$T/work" push -q "$T/gw.git" v1.2.0 test-v1.2.3
  deploy "$MAIN" || { fail "$(cat "$T/out")"; return; }
  called "deploy-roll.sh $MAIN v1.2.3 " || { fail "did not promote test version v1.2.3: $(calls)"; return; }
  local tagged
  tagged=$(git -C "$T/gw.git" rev-parse -q --verify "refs/tags/v1.2.3^{commit}" 2>/dev/null || true)
  [[ "$tagged" == "$MAIN" ]] || { fail "v1.2.3 points to '$tagged', expected $MAIN"; return; }
  if git -C "$T/gw.git" rev-parse -q --verify refs/tags/v1.2.4 >/dev/null 2>&1; then
    fail "bumped past test version to v1.2.4"
  fi
}

# Production only ever runs images the test server already ran.
t_builds_and_asks_ci_nothing() {
  deploy "$MAIN" || { fail "$(cat "$T/out")"; return; }
  if called '^docker' || called '^ngit'; then fail "$(calls)"; fi
}

t_every_google_call_names_the_project() {
  deploy "$MAIN" || { fail "$(cat "$T/out")"; return; }
  local missing
  missing=$(calls | grep -E '^gcloud (compute|artifacts)' | grep -v -- '--project=test-project' || true)
  [[ $(count '^gcloud compute') -ge 3 && -z "$missing" ]] || fail "without --project: $missing"
}

t_a_refused_ssh_login_is_retried() {
  FAKE_LOGIN_EXITS="255 0" deploy "$MAIN" || { fail "$(cat "$T/out")"; return; }
  [[ $(count '--command true') == 2 ]] || fail "$(calls)"
}

t_a_login_refused_three_times_leaves_production_untouched() {
  if FAKE_LOGIN_EXITS="255" deploy "$MAIN"; then fail "reported success"; return; fi
  if called 'deploy-roll.sh' || called '^gcloud compute scp'; then fail "$(calls)"; fi
}

t_an_ssh_failure_before_the_roll_is_retried() {
  FAKE_ROLL_EXITS="255 0" deploy "$MAIN" || { fail "$(cat "$T/out")"; return; }
  [[ $(count 'deploy-roll.sh') == 2 ]] || fail "$(calls)"
}

t_a_failed_roll_is_not_run_again() {
  if FAKE_ROLL_EXITS="1" deploy "$MAIN"; then fail "reported success"; return; fi
  [[ $(count 'deploy-roll.sh') == 1 ]] || fail "$(calls)"
}

t_the_clone_is_removed_afterwards() {
  deploy "$MAIN" || { fail "$(cat "$T/out")"; return; }
  [[ -z "$(ls -A "$T/tmp")" ]] || fail "left behind: $(ls -A "$T/tmp")"
}

t_a_tunnel_lost_mid_roll_is_not_run_again() {
  if FAKE_ROLL_EXITS="drop 0" deploy "$MAIN"; then fail "reported success"; return; fi
  [[ $(grep -c 'deploy-roll.sh' "$T/calls") == 1 ]] || { fail "ran deploy-roll.sh again: $(calls)"; return; }
  grep -q "check the VM" "$T/out" || fail "$(cat "$T/out")"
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

t_no_chunks_uploads_nothing() {
  deploy --no-chunks "$MAIN" || { fail "$(cat "$T/out")"; return; }
  if called '^gcloud storage' || called '^chunker'; then fail "$(calls)"; fi
}

t_chunks_are_uploaded_and_latest_written_last() {
  deploy "$MAIN" || { fail "$(cat "$T/out")"; return; }
  called "^gcloud storage cp --no-clobber .*chunk.json gs://test-bucket/chunk/$MAIN/chunk.json | as=$SA$" || { fail "$(calls)"; return; }
  called "^gcloud storage cp --no-clobber .*chunk.bin gs://test-bucket/chunk/$MAIN/chunk.bin | as=$SA$" || { fail "$(calls)"; return; }
  calls | grep '^gcloud storage cp' | tail -1 | grep -q "gs://test-bucket/chunk/latest.json | as=$SA$" || fail "$(calls)"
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

run_tests() {
  local t
  for t in $(declare -F | awk '{print $3}' | grep '^t_'); do
    [[ -z "${1:-}" || "$t" == *"$1"* ]] || continue
    T="$(mktemp -d "$ROOT_TMP/deploy-production-test.XXXXXXXX")"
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
