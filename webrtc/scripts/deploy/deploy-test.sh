#!/usr/bin/env bash
#
# Deploys one commit of gitworkshop's main to the test server, from a
# maintainer's own machine: what GitHub's `deploy` and `chunk-sync` jobs in
# .github/workflows/ci.yaml do, for after the move to gitworkshop (AD.1 in
# webrtc/docs/gitworkshop/GITWORKSHOP_MIGRATION_REQUIREMENTS.md).
#
# Usage:
#   webrtc/scripts/deploy/deploy-test.sh [--repo <nostr-url|folder>] [--no-chunks] [--skip-ci] <commit-id>
#
#   --repo       the gitworkshop repository, TEAM_REPO by default
#   --no-chunks  skip the upload of the chunks MoreInLaw - Offline's drafting
#                helper searches
#   --skip-ci    deploy without a green ngit-ci result: only for a maintainer's
#                deliberate choice (the deploy monitor's "Deploy even if CI
#                isn't green"), never for the automatic deploy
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
# GCP_DEPLOY_SA, GCP_PROJECT, VM_NAME, VM_ZONE, and CHUNK_BUCKET unless
# --no-chunks. WEB_LAWYER_SIGNUP and PAYMENTS_ENABLED default to true.

set -euo pipefail

# shellcheck source=deploy-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/deploy-lib.sh"
CHUNK_BUCKET="${CHUNK_BUCKET:-}"
CHUNKED_SOURCE=(webrtc/src-rust/src webrtc/src webrtc/code-chunker webrtc/scripts/chunker.sh)

repo="$TEAM_REPO" chunks=1 skip_ci=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo) [[ $# -ge 2 ]] || die "--repo needs a value"; repo="$2"; shift 2 ;;
    --no-chunks) chunks=0; shift ;;
    --skip-ci) skip_ci=1; shift ;;
    -*) die "unknown option $1" ;;
    *) break ;;
  esac
done
[[ $# -eq 1 ]] || die "usage: deploy-test.sh [--repo <nostr-url|folder>] [--no-chunks] [--skip-ci] <commit-id>"
require_commit_id "$1"
require_repo "$repo"
require_settings AR_HOST GCP_DEPLOY_SA GCP_PROJECT VM_NAME VM_ZONE
[[ $chunks -eq 0 ]] || require_settings CHUNK_BUCKET
require_tools git gcloud docker ngit jq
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
label=$(release_label "$sha") || exit 1
say "release label: $label"

act_as_cd_deployer
gcloud auth configure-docker "${AR_HOST%%/*}" --quiet

# Every image is built before any is pushed, so a failed build ships nothing.
# The web build arguments must stay those of ci.yaml's "Build and push web"
# (the drift test in tests/ compares them): VITE_* is baked in at build time.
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

[[ $chunks == 1 ]] || { say "chunks skipped (--no-chunks)"; exit 0; }

published=$(gcloud storage cat "gs://$CHUNK_BUCKET/chunk/latest.json" 2>/dev/null | jq -r '.ad_sha' 2>/dev/null || true)
if [[ -n "$published" ]] && git cat-file -e "$published^{commit}" 2>/dev/null &&
  git diff --quiet "$published" "$sha" -- "${CHUNKED_SOURCE[@]}"; then
  say "chunked source unchanged since $published; nothing to publish"
  exit 0
fi
say "cutting and uploading the chunks"
bash webrtc/scripts/chunker.sh "$WORK/chunk"
# --no-clobber: cd-deployer can add objects but not overwrite them.
gcloud storage cp --no-clobber "$WORK/chunk/chunk.json" "gs://$CHUNK_BUCKET/chunk/$sha/chunk.json"
gcloud storage cp --no-clobber "$WORK/chunk/chunk.bin" "gs://$CHUNK_BUCKET/chunk/$sha/chunk.bin"
source "$WORK/chunk/meta.env"
jq -n \
  --arg ad_sha "$sha" \
  --arg path "chunk/$sha/chunk.json" \
  --arg bin_path "chunk/$sha/chunk.bin" \
  --arg bin_sha256 "$BIN_SHA256" \
  --argjson bin_bytes "$BIN_BYTES" \
  --arg sha256 "$SHA256" \
  --arg synced_at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --argjson bytes "$BYTES" \
  --argjson format_version "$FORMAT_VERSION" \
  --argjson chunks "$CHUNKS" \
  '{ad_sha: $ad_sha, format_version: $format_version, path: $path, bin_path: $bin_path, bin_bytes: $bin_bytes, bin_sha256: $bin_sha256, bytes: $bytes, sha256: $sha256, chunks: $chunks, synced_at: $synced_at}' \
  >"$WORK/latest.json"
# Last, so the helper only ever sees a pointer to chunks that finished uploading.
gcloud storage cp "$WORK/latest.json" "gs://$CHUNK_BUCKET/chunk/latest.json"
say "chunks published for $sha"
