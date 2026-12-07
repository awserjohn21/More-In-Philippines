#!/usr/bin/env bash
#
# Offline tests for release.sh. gcloud, docker and ngit are fakes on PATH that
# log every call (with the impersonated account they saw) to $T/calls, and a
# bare repository in a temporary folder stands in for gitworkshop, so nothing
# reaches Google Cloud, a registry or a relay.
#
# Usage:
#   bash webrtc/scripts/deploy/tests/release.test.sh [name-filter]

set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../release.sh"
NOTES_SCRIPT="$HERE/../../release-notes.sh"
ROOT_TMP="${TMPDIR:-/tmp}"
AR="registry.example.invalid/project/repo"
SA="cd-deployer@project.iam.gserviceaccount.example"
NPUB="npub1maintainerforthetests"
PASS=0
FAIL=0

fail() { echo "    $*"; return 1; }
calls() { cat "$T/calls" 2>/dev/null; }
called() { calls | grep -q -- "$1"; }

# Every fake logs "<tool> <args> | as=<impersonated account>".
make_fakes() {
  mkdir -p "$T/bin"
  cat >"$T/bin/gcloud" <<'EOF'
#!/usr/bin/env bash
echo "gcloud $* | as=${CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT:-}" >>"$T/calls"
case "$1 $2 $3 $4" in
  "auth print-access-token "*) exit "${FAKE_TOKEN_EXIT:-0}" ;;
  "artifacts docker images describe")
    [[ -n "${FAKE_MISSING:-}" && "$5" == */"$FAKE_MISSING":* ]] && exit 1
    exit 0 ;;
  "artifacts docker tags add") exit "${FAKE_LABEL_EXIT:-0}" ;;
  "artifacts docker tags list")
    [[ -n "${FAKE_REGISTRY_TAG:-}" && "$5" == */"${FAKE_REGISTRY_IMAGE:-backend}" ]] && echo "$FAKE_REGISTRY_TAG"
    exit "${FAKE_TAGS_LIST_EXIT:-0}" ;;
esac
exit 0
EOF
  cat >"$T/bin/ngit" <<'EOF'
#!/usr/bin/env bash
echo "ngit $*" >>"$T/calls"
exit "${FAKE_CI_EXIT:-0}"
EOF
  printf '#!/usr/bin/env bash\necho "docker $*" >>"$T/calls"\n' >"$T/bin/docker"
  chmod +x "$T/bin/"*
}

put() { mkdir -p "$(dirname "$1/$2")" && printf '%s\n' "$3" >"$1/$2"; }
commit_all() { git -C "$1" add -A && git -C "$1" commit -q -m "$2"; }

# gitworkshop as a bare repository: main has a released v0.9.0, then a feature
# and a fix; `side` never reached main. The commits carry the real
# release-notes.sh, as gitworkshop's main does.
make_gitworkshop() {
  git init -q "$T/work"
  mkdir -p "$T/work/webrtc/scripts"
  cp "$NOTES_SCRIPT" "$T/work/webrtc/scripts/release-notes.sh"
  put "$T/work" webrtc/src/app.ts "one"
  commit_all "$T/work" "chore: start"
  OLD=$(git -C "$T/work" rev-parse HEAD)
  git -C "$T/work" tag -a v0.9.0 -m "MoreInLaw 0.9.0 (alpha)"
  put "$T/work" webrtc/src/app.ts "two"
  commit_all "$T/work" "feat(chat): add read receipts"
  put "$T/work" webrtc/src/app.ts "three"
  commit_all "$T/work" "fix(auth): keep the session after a refresh"
  MAIN=$(git -C "$T/work" rev-parse HEAD)
  git -C "$T/work" checkout -qb side
  put "$T/work" webrtc/src/app.ts "four"
  commit_all "$T/work" "feat: never merged"
  SIDE=$(git -C "$T/work" rev-parse HEAD)
  git -C "$T/work" checkout -q main
  git init -q --bare "$T/gw.git"
  git -C "$T/work" push -q "$T/gw.git" main side v0.9.0
}

setup_test() {
  export T
  export GIT_CONFIG_GLOBAL="$T/gitconfig" GIT_CONFIG_NOSYSTEM=1
  git config --global init.defaultBranch main
  git config --global user.name "Real Name"
  git config --global user.email real.name@example.invalid
  git config --global nostr.npub "$NPUB"
  make_fakes
  make_gitworkshop
  export PATH="$T/bin:$PATH" AR_HOST="$AR" GCP_DEPLOY_SA="$SA" GCP_PROJECT=test-project TMPDIR="$T/tmp" \
    DEPLOY_ENV_FILE="$T/deploy.env"
  mkdir -p "$T/tmp"
  unset CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT FAKE_TOKEN_EXIT FAKE_MISSING FAKE_LABEL_EXIT FAKE_CI_EXIT \
    FAKE_REGISTRY_TAG FAKE_REGISTRY_IMAGE FAKE_TAGS_LIST_EXIT TEAM_REPO
}

# The confirmation is typed on stdin: the tag, unless a test says otherwise.
# $1 is the version; the tag typed is v$1.
release() {
  local answer="${ANSWER-v$1}"
  printf '%s\n' "$answer" | "$SCRIPT" --repo "$T/gw.git" "$@" >"$T/out" 2>&1
}

tag_in_gitworkshop() { git -C "$T/gw.git" rev-parse -q --verify "refs/tags/$1" >/dev/null; }
tag_message() { git -C "$T/gw.git" tag -l --format='%(contents)' "$1"; }

nothing_released() {
  if called 'tags add'; then fail "labelled an image: $(calls)"; return; fi
  if git -C "$T/gw.git" tag -l | grep -qv '^v0.9.0$'; then fail "pushed a tag: $(git -C "$T/gw.git" tag -l)"; fi
}

t_refuses_without_ar_host() {
  unset AR_HOST
  if release 1.0.0; then fail "released with no registry"; return; fi
  grep -q "AR_HOST" "$T/out" || { fail "$(cat "$T/out")"; return; }
  if called '^gcloud'; then fail "called gcloud before refusing: $(calls)"; return; fi
  nothing_released
}

t_refuses_without_repo() {
  if printf 'v1.0.0\n' | "$SCRIPT" 1.0.0 >"$T/out" 2>&1; then fail "released with no repository"; return; fi
  grep -q "TEAM_REPO" "$T/out" || { fail "$(cat "$T/out")"; return; }
  nothing_released
}

t_refuses_a_version_that_is_not_semver() {
  local v
  for v in v1.0.0 1.0 1.0.0+build.1 01.0.0 1.0.0-; do
    : >"$T/calls"
    if ANSWER="v$v" release "$v"; then fail "accepted $v"; return; fi
    grep -q "SemVer" "$T/out" || { fail "$v: $(cat "$T/out")"; return; }
    nothing_released || return
  done
}

t_refuses_an_unknown_stage() {
  if release 1.0.0 --stage gamma; then fail "accepted stage gamma"; return; fi
  grep -q "stage" "$T/out" || { fail "$(cat "$T/out")"; return; }
  nothing_released
}

t_refuses_a_pre_release_as_stable() {
  if release 1.0.0-rc.1 --stage stable; then fail "released a pre-release as stable"; return; fi
  grep -q "pre-release" "$T/out" || { fail "$(cat "$T/out")"; return; }
  nothing_released
}

t_refuses_a_version_that_already_exists() {
  if release 0.9.0; then fail "reused v0.9.0"; return; fi
  grep -q "already exists" "$T/out" || { fail "$(cat "$T/out")"; return; }
  if called 'tags add'; then fail "$(calls)"; fi
}

# The one-commit snapshot carries none of GitHub's tags, yet GitHub's releases
# labelled the images; moving such a label would rewrite a released version.
t_refuses_a_version_the_registry_already_holds() {
  local img
  for img in backend web yjs peerjs; do
    : >"$T/calls"
    if FAKE_REGISTRY_TAG=v1.0.0 FAKE_REGISTRY_IMAGE="$img" release 1.0.0; then fail "relabelled $img's v1.0.0"; return; fi
    grep -q "$AR/$img is already labelled v1.0.0" "$T/out" || { fail "$(cat "$T/out")"; return; }
    nothing_released || return
  done
}

t_a_registry_tag_that_only_starts_the_same_is_no_clash() {
  FAKE_REGISTRY_TAG=v1.0.0-rc.1 release 1.0.0 || fail "$(cat "$T/out")"
}

t_refuses_when_the_registry_tags_cannot_be_read() {
  if FAKE_TAGS_LIST_EXIT=1 release 1.0.0; then fail "released without knowing the registry's tags"; return; fi
  grep -q "could not read the tags of $AR/backend" "$T/out" || { fail "$(cat "$T/out")"; return; }
  nothing_released
}

t_refuses_a_commit_not_on_main() {
  if release 1.0.0 "$SIDE"; then fail "released a commit that never reached main"; return; fi
  grep -q "not on main" "$T/out" || { fail "$(cat "$T/out")"; return; }
  nothing_released
}

t_refuses_an_argument_that_is_not_a_commit_id() {
  if release 1.0.0 main; then fail "accepted a branch name"; return; fi
  grep -q "commit id" "$T/out" || { fail "$(cat "$T/out")"; return; }
  nothing_released
}

t_refuses_when_the_google_sign_in_has_expired() {
  if FAKE_TOKEN_EXIT=1 release 1.0.0; then fail "released without a sign-in"; return; fi
  grep -q "gcloud auth login" "$T/out" || { fail "$(cat "$T/out")"; return; }
  nothing_released
}

t_refuses_when_ci_is_not_green() {
  if FAKE_CI_EXIT=1 release 1.0.0; then fail "released without a green CI run"; return; fi
  grep -q "ngit-ci" "$T/out" || { fail "$(cat "$T/out")"; return; }
  nothing_released
}

t_asks_ngit_ci_for_a_maintainer_directed_result() {
  release 1.0.0 || { fail "$(cat "$T/out")"; return; }
  called "^ngit ci status $MAIN --require-ci-trust maintainer-directed" || fail "$(calls)"
}

t_refuses_when_any_image_is_not_in_the_registry() {
  local img
  for img in backend web yjs peerjs; do
    : >"$T/calls"
    if FAKE_MISSING="$img" release 1.0.0; then fail "released with $img missing"; return; fi
    grep -q "$AR/$img:$MAIN" "$T/out" || { fail "$(cat "$T/out")"; return; }
    nothing_released || return
  done
}

t_refuses_a_wrong_confirmation() {
  if ANSWER=yes release 1.0.0; then fail "released on \"yes\""; return; fi
  grep -q "v1.0.0" "$T/out" || { fail "$(cat "$T/out")"; return; }
  nothing_released
}

t_refuses_when_no_npub_is_configured() {
  git config --global --unset nostr.npub
  if release 1.0.0; then fail "tagged without an npub"; return; fi
  grep -q "nostr.npub" "$T/out" || { fail "$(cat "$T/out")"; return; }
  nothing_released
}

t_releases_main_by_default() {
  release 1.0.0 || { fail "$(cat "$T/out")"; return; }
  [[ "$(git -C "$T/gw.git" rev-parse 'v1.0.0^{commit}')" == "$MAIN" ]] || fail "v1.0.0 is not on main's tip"
}

t_releases_the_commit_given() {
  release 1.0.0 "${OLD:0:12}" || { fail "$(cat "$T/out")"; return; }
  [[ "$(git -C "$T/gw.git" rev-parse 'v1.0.0^{commit}')" == "$OLD" ]] || fail "v1.0.0 is not on $OLD"
}

t_labels_the_four_images_as_cd_deployer() {
  release 1.0.0 || { fail "$(cat "$T/out")"; return; }
  local img
  for img in backend web yjs peerjs; do
    called "^gcloud artifacts docker tags add $AR/$img:$MAIN $AR/$img:v1.0.0 .*--project=test-project.*| as=$SA$" || { fail "$img: $(calls)"; return; }
  done
}

t_a_failed_label_pushes_no_tag() {
  if FAKE_LABEL_EXIT=1 release 1.0.0; then fail "reported success"; return; fi
  if tag_in_gitworkshop v1.0.0; then fail "pushed v1.0.0 after a failed label"; fi
}

t_the_tag_is_annotated_with_the_title_and_stage() {
  release 1.0.0 --stage beta || { fail "$(cat "$T/out")"; return; }
  [[ "$(git -C "$T/gw.git" cat-file -t v1.0.0)" == tag ]] || { fail "not an annotated tag"; return; }
  tag_message v1.0.0 | head -1 | grep -qx "MoreInLaw 1.0.0 (beta)" || fail "$(tag_message v1.0.0)"
}

t_the_stage_is_alpha_by_default() {
  release 1.0.0 || { fail "$(cat "$T/out")"; return; }
  tag_message v1.0.0 | head -1 | grep -qx "MoreInLaw 1.0.0 (alpha)" || fail "$(tag_message v1.0.0)"
}

t_a_stable_title_has_no_stage() {
  release 1.0.0 --stage stable || { fail "$(cat "$T/out")"; return; }
  tag_message v1.0.0 | head -1 | grep -qx "MoreInLaw 1.0.0" || fail "$(tag_message v1.0.0)"
}

t_a_pre_release_says_so() {
  release 1.0.0-rc.1 --stage "release candidate" || { fail "$(cat "$T/out")"; return; }
  tag_message v1.0.0-rc.1 | head -1 | grep -qx "MoreInLaw 1.0.0-rc.1 (release candidate)" || { fail "$(tag_message v1.0.0-rc.1)"; return; }
  tag_message v1.0.0-rc.1 | grep -q "^Pre-release" || fail "$(tag_message v1.0.0-rc.1)"
}

t_the_notes_list_the_changes_since_the_last_release() {
  release 1.0.0 --summary "For QA: the new chat" || { fail "$(cat "$T/out")"; return; }
  local msg
  msg=$(tag_message v1.0.0)
  grep -q "For QA: the new chat" <<<"$msg" || { fail "$msg"; return; }
  grep -q "\*\*chat:\*\* add read receipts" <<<"$msg" || { fail "$msg"; return; }
  grep -q "\*\*auth:\*\* keep the session after a refresh" <<<"$msg" || { fail "$msg"; return; }
  grep -q "since v0.9.0" <<<"$msg" || fail "$msg"
}

# gitworkshop's history began as one commit without GitHub's tags, so its
# first release takes this path.
t_the_first_release_names_the_product() {
  git -C "$T/gw.git" tag -d v0.9.0 >/dev/null
  release 0.9.1 --summary "Continues from v0.9.0" || { fail "$(cat "$T/out")"; return; }
  local msg
  msg=$(tag_message v0.9.1)
  grep -q "Continues from v0.9.0" <<<"$msg" || { fail "$msg"; return; }
  grep -q "First tagged release of MoreInLaw\." <<<"$msg" || { fail "$msg"; return; }
  if grep -qiE "auto ?drafter|MIL - Online" <<<"$msg"; then fail "$msg"; fi
}

# GitHub's compare page does not hold gitworkshop's commits.
t_the_notes_carry_no_github_link() {
  release 1.0.0 || { fail "$(cat "$T/out")"; return; }
  if tag_message v1.0.0 | grep -qi "github.com"; then fail "$(tag_message v1.0.0)"; fi
}

# A real name or email on gitworkshop is published for good (GD.11).
t_the_tagger_is_the_npub_never_the_real_name() {
  release 1.0.0 || { fail "$(cat "$T/out")"; return; }
  local tagger
  tagger=$(git -C "$T/gw.git" tag -l --format='%(taggername) %(taggeremail)' v1.0.0)
  [[ "$tagger" == "$NPUB <$NPUB>" ]] || fail "tagger: $tagger"
}

t_builds_and_deploys_nothing() {
  release 1.0.0 || { fail "$(cat "$T/out")"; return; }
  if called '^docker' || called '^gcloud compute' || called '^gcloud storage'; then fail "$(calls)"; fi
}

t_the_clone_is_removed_afterwards() {
  release 1.0.0 || { fail "$(cat "$T/out")"; return; }
  [[ -z "$(ls -A "$T/tmp")" ]] || fail "left behind: $(ls -A "$T/tmp")"
}

run_tests() {
  local t
  for t in $(declare -F | awk '{print $3}' | grep '^t_'); do
    [[ -z "${1:-}" || "$t" == *"$1"* ]] || continue
    T="$(mktemp -d "$ROOT_TMP/release-test.XXXXXXXX")"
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
