#!/usr/bin/env bash
#
# Deploys one commit of gitworkshop's main to the test server, from a
# maintainer's own machine, in place of GitHub's former CD `deploy` job (AD.1
# in webrtc/docs/gitworkshop/GITWORKSHOP_MIGRATION_REQUIREMENTS.md). Code chunk
# sync runs only on production deploys (deploy-production.sh).
#
# Usage:
#   webrtc/scripts/deploy/deploy-test.sh [--repo <nostr-url|folder>] [--skip-ci] [--no-tag] <commit-id>
#
#   --repo       the gitworkshop repository, TEAM_REPO by default
#   --skip-ci    deploy without a green ngit-ci result: only for a maintainer's
#                deliberate choice (the deploy monitor's "Deploy even if CI
#                isn't green"), never for the automatic deploy
#   --no-tag     skip auto-bumping the test-vX.Y.Z version tag on forward deploys
#
# Before anything is built it refuses a commit that is not on gitworkshop's
# main, or whose ngit-ci result is not green, or a Google sign-in that has
# expired (`gcloud auth login`). Then it acts as cd-deployer, builds the four
# images from that commit in a fresh clone, pushes them, and runs
# deploy-roll.sh on the VM (backup, migrate, roll, health check, rollback).
#
# Exit 3: ngit-ci has no green result yet. Exit 4: it failed before the
# server was touched (a clone, a build, a push, an ssh login), so running it
# again is safe. Any other failure may have reached the server.
#
# Settings, from deploy.env (see deploy-lib.sh): TEAM_REPO, AR_HOST,
# GCP_DEPLOY_SA, GCP_PROJECT, VM_NAME, VM_ZONE. WEB_LAWYER_SIGNUP and
# PAYMENTS_ENABLED default to true.

set -euo pipefail

# shellcheck source=deploy-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/deploy-lib.sh"

repo="$TEAM_REPO" skip_ci=0 auto_tag=1
while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo) [[ $# -ge 2 ]] || die "--repo needs a value"; repo="$2"; shift 2 ;;
    # Accepted as a no-op so auto-deploy-test.sh and manual-deploy-test.sh stay compatible.
    --no-chunks) shift ;;
    --skip-ci) skip_ci=1; shift ;;
    --no-tag) auto_tag=0; shift ;;
    -*) die "unknown option $1" ;;
    *) break ;;
  esac
done
[[ $# -eq 1 ]] || die "usage: deploy-test.sh [--repo <nostr-url|folder>] [--skip-ci] [--no-tag] <commit-id>"
require_commit_id "$1"
require_repo "$repo"
require_settings AR_HOST GCP_DEPLOY_SA GCP_PROJECT VM_NAME VM_ZONE
require_tools git gcloud docker ngit
require_sign_in

WORK="$(mktemp -d "${TMPDIR:-/tmp}/deploy-test.XXXXXXXX")"
IMAGES=()
rolled=0
cleanup() {
  local status=$?
  [[ ${#IMAGES[@]} -eq 0 ]] || docker rmi "${IMAGES[@]}" >/dev/null 2>&1 || true
  rm -rf -- "$WORK"
  # 4: the server was never touched, so auto-deploy-test.sh may try again. Once
  # deploy-roll.sh may have run, trying again would back up and migrate twice.
  [[ $status -eq 0 || $status -eq 3 || $rolled -eq 1 ]] || exit 4
}
trap cleanup EXIT

clone_gitworkshop "$repo" "$WORK/src"
cd "$WORK/src"

sha=$(commit_on_main "$1" "$repo") || exit 1
if [[ $skip_ci -eq 1 ]]; then
  say "skipping the CI check (asked by hand)"
else
  say "checking ngit-ci's result for $sha"
  # Exit 3, not die's 1: auto-deploy-test.sh tries again later on this one.
  ngit ci status "$sha" --require-ci-trust maintainer-directed ||
    { echo "$PROG: ngit-ci has no green result for $sha from a maintainer-directed run; nothing was deployed" >&2; exit 3; }
fi

git checkout -q --detach "$sha"

new_test_tag=""
npub=""
label=""
if [[ $auto_tag -eq 1 ]]; then
  existing_prod=$(git tag --points-at "$sha" --list 'v[0-9]*' --sort=-v:refname | head -n1 || true)
  existing_test=$(git tag --points-at "$sha" --list 'test-v[0-9]*' --sort=-v:refname | head -n1 || true)
  latest_ver=$(highest_version_tag)
  if [[ -n "$existing_prod" ]]; then
    label="$existing_prod"
  elif [[ -n "$existing_test" ]]; then
    label="${existing_test#test-}"
  elif [[ -n "$latest_ver" ]] && is_older_than_version "$sha" "$latest_ver"; then
    say "$sha is older than $latest_ver; not creating a new test tag"
  elif [[ "$latest_ver" =~ ^v([0-9]+)\.([0-9]+)\.([0-9]+)$ ]]; then
    next_ver="v${BASH_REMATCH[1]}.${BASH_REMATCH[2]}.$((BASH_REMATCH[3] + 1))"
    new_test_tag="test-$next_ver"
    npub=$(git config nostr.npub || true)
    [[ "$npub" == npub1* ]] ||
      die "no nostr.npub in your git config; the test tag $new_test_tag is signed off as your npub, never your name (pass --no-tag to skip tagging)"
    label="$next_ver"
  fi
fi

if [[ -z "$label" ]]; then
  label=$(release_label "$sha") || exit 1
fi
say "release label: $label"

act_as_cd_deployer
gcloud auth configure-docker "${AR_HOST%%/*}" --quiet

# Every image is built before any is pushed, so a failed build ships nothing.
# The web build arguments must stay those of docker-compose.deploy.yaml's web
# service: VITE_* is baked in at build time.
say "building the four images"
IMAGES=("$AR_HOST/backend:$sha" "$AR_HOST/web:$sha" "$AR_HOST/yjs:$sha" "$AR_HOST/peerjs:$sha")
docker build -f webrtc/Dockerfile.backend -t "$AR_HOST/backend:$sha" webrtc
docker build -f webrtc/Dockerfile.frontend -t "$AR_HOST/web:$sha" webrtc \
  --build-arg VITE_API_URL=/backend \
  --build-arg VITE_WS_URL_QUILL=/yjs \
  --build-arg VITE_WS_URL_PEER=/peerjs \
  --build-arg VITE_PAYWALL_SERVER_URL=/paywall \
  --build-arg VITE_ROOM_CHAT_TRANSPORT=mls \
  --build-arg "VITE_PAYMENTS_ENABLED=${PAYMENTS_ENABLED:-true}" \
  --build-arg "VITE_WEB_LAWYER_SIGNUP=${WEB_LAWYER_SIGNUP:-true}" \
  --build-arg "VITE_APP_VERSION=$label"
docker build -f webrtc/Dockerfile.node-services -t "$AR_HOST/yjs:$sha" -t "$AR_HOST/peerjs:$sha" webrtc
say "pushing them to $AR_HOST"
for image in "${IMAGES[@]}"; do docker push "$image"; done

say "copying the deploy files to $VM"
check_vm_login
bash webrtc/scripts/make-deploy-bundle.sh "$WORK/deploy-$sha.tgz" test
retry vm scp "$WORK/deploy-$sha.tgz" "$VM:/tmp/" || die "could not copy the deploy files; the server is untouched"
retry vm ssh "$VM" --command "if [ -f /tmp/deploy-$sha.tgz ]; then sudo tar xzf /tmp/deploy-$sha.tgz --no-same-owner -C /opt/autodrafter && rm -f /tmp/deploy-$sha.tgz; fi" ||
  die "could not unpack the deploy files on $VM"

rolled=1
roll_vm "$sha" "$label"

if [[ -n "$new_test_tag" ]]; then
  GIT_COMMITTER_NAME="$npub" GIT_COMMITTER_EMAIL="$npub" \
    git tag -a "$new_test_tag" -m "MoreInLaw ${label#v} (test)" "$sha"
  git push -q origin "refs/tags/$new_test_tag"
  say "tagged $sha as $new_test_tag ($label)"
fi
