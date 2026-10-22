#!/usr/bin/env bash
#
# Deploys one commit of gitworkshop's main to the test server, from a
# maintainer's own machine: what GitHub's `deploy` and `chunk-sync` jobs in
# .github/workflows/ci.yaml do, for after the move to gitworkshop (AD.1 in
# webrtc/docs/gitworkshop/GITWORKSHOP_MIGRATION_REQUIREMENTS.md).
#
# Usage:
#   webrtc/scripts/deploy/deploy-test.sh [--repo <nostr-url|folder>] [--no-chunks] <commit-id>
#
#   --repo       the gitworkshop repository, the team's by default
#   --no-chunks  skip the upload of the chunks MIL - Offline's drafting
#                helper searches
#
# Before anything is built it refuses a commit that is not on gitworkshop's
# main, or whose ngit-ci result is not green, or a Google sign-in that has
# expired (`gcloud auth login`). Then it acts as cd-deployer, builds the four
# images from that commit in a fresh clone, pushes them, and runs
# deploy-roll.sh on the VM (backup, migrate, roll, health check, rollback).
#
# Settings, with the defaults of ci.yaml's deploy job: AR_HOST, GCP_DEPLOY_SA,
# GCP_PROJECT, VM_NAME, VM_ZONE, CHUNK_BUCKET, WEB_LAWYER_SIGNUP.

set -euo pipefail

TEAM_REPO="nostr://npub10s66qv7qjlrvpscqt87nguln2ug69d39j2qnk74agkgz07dswhvs0hw08v/relay.ngit.dev/More-In-Law---Online"
AR_HOST="${AR_HOST:-asia-southeast1-docker.pkg.dev/white-list-504802-c8/autodrafter-video-test}"
GCP_DEPLOY_SA="${GCP_DEPLOY_SA:-cd-deployer@white-list-504802-c8.iam.gserviceaccount.com}"
GCP_PROJECT="${GCP_PROJECT:-white-list-504802-c8}"
VM="${VM_NAME:-autodrafter-video-test}"
ZONE="${VM_ZONE:-us-west1-b}"
CHUNK_BUCKET="${CHUNK_BUCKET:-moreinlaw-chunk}"
RETRY_SLEEP="${DEPLOY_RETRY_SLEEP:-20}"
CHUNKED_SOURCE=(webrtc/src-rust/src webrtc/src webrtc/code-chunker webrtc/scripts/chunker.sh)

die() { echo "deploy-test: $*" >&2; exit 1; }
say() { echo "==> $*"; }

repo="$TEAM_REPO" chunks=1
while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo) [[ $# -ge 2 ]] || die "--repo needs a value"; repo="$2"; shift 2 ;;
    --no-chunks) chunks=0; shift ;;
    -*) die "unknown option $1" ;;
    *) break ;;
  esac
done
[[ $# -eq 1 ]] || die "usage: deploy-test.sh [--repo <nostr-url|folder>] [--no-chunks] <commit-id>"
[[ "$1" =~ ^[0-9a-f]{7,40}$ ]] || die "\"$1\" is not a commit id; give the id of a commit on gitworkshop's main"

for tool in git gcloud docker ngit jq; do
  command -v "$tool" >/dev/null || die "$tool is not installed"
done
# As yourself: acting as cd-deployer starts from your own sign-in.
gcloud auth print-access-token >/dev/null 2>&1 ||
  die "your Google sign-in has expired; run gcloud auth login, then try again"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/deploy-test.XXXXXXXX")"
IMAGES=()
cleanup() {
  [[ ${#IMAGES[@]} -eq 0 ]] || docker rmi "${IMAGES[@]}" >/dev/null 2>&1 || true
  rm -rf -- "$WORK"
}
trap cleanup EXIT

# `git clone nostr://` has hung; the grasp server's https address answers.
# ngit then needs origin to be the nostr:// address to find the repository.
say "cloning $repo"
if [[ "$repo" =~ ^nostr://([^/]+)/([^/]+)/(.+)$ ]]; then
  git clone -q "https://${BASH_REMATCH[2]}/${BASH_REMATCH[1]}/${BASH_REMATCH[3]}.git" "$WORK/src"
  git -C "$WORK/src" remote set-url origin "$repo"
else
  git clone -q "$repo" "$WORK/src"
fi
cd "$WORK/src"

sha=$(git rev-parse -q --verify "$1^{commit}" 2>/dev/null) || die "$1 is not on gitworkshop ($repo)"
git merge-base --is-ancestor "$sha" refs/remotes/origin/main ||
  die "$sha is not on main of $repo; only what was merged there is deployed"
say "checking ngit-ci's result for $sha"
ngit ci status "$sha" --require-ci-trust maintainer-directed ||
  die "ngit-ci has no green result for $sha from a maintainer-directed run; nothing was deployed"

git checkout -q --detach "$sha"
label=$(git describe --tags --match 'v[0-9]*' --always)
[[ "$label" =~ ^[0-9A-Za-z.-]+$ ]] || die "unexpected release label: $label"
say "release label: $label"

# Exported here only, so it ends with the script: from now on gcloud, and the
# docker credential helper that calls it, act as cd-deployer, and Google logs
# who borrowed it.
export CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT="$GCP_DEPLOY_SA"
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
  --build-arg "VITE_WEB_LAWYER_SIGNUP=${WEB_LAWYER_SIGNUP:-true}" \
  --build-arg "VITE_APP_VERSION=$label"
docker build -f webrtc/Dockerfile.node-services -t "$AR_HOST/yjs:$sha" -t "$AR_HOST/peerjs:$sha" webrtc
say "pushing them to $AR_HOST"
for image in "${IMAGES[@]}"; do docker push "$image"; done

# --project: GitHub's sign-in action sets one; a maintainer's gcloud may have none.
vm() { gcloud compute "$1" "${@:2}" --project="$GCP_PROJECT" --zone="$ZONE" --tunnel-through-iap --quiet --strict-host-key-checking=no; }
retry() {
  local attempt
  for attempt in 1 2 3; do
    "$@" && return 0
    echo "deploy-test: $1 $2 failed (attempt $attempt of 3)" >&2
    [[ $attempt -lt 3 ]] && sleep $((attempt * RETRY_SLEEP))
  done
  return 1
}

# Retries as ci.yaml's job does: OS Login has refused a fresh key for a few
# seconds after it was registered.
say "copying the deploy files to $VM"
retry vm ssh "$VM" --command true || die "could not log in to $VM over IAP; the server is untouched"
bash webrtc/scripts/make-deploy-bundle.sh "$WORK/deploy-$sha.tgz" test
retry vm scp "$WORK/deploy-$sha.tgz" "$VM:/tmp/" || die "could not copy the deploy files; the server is untouched"
retry vm ssh "$VM" --command "if [ -f /tmp/deploy-$sha.tgz ]; then sudo tar xzf /tmp/deploy-$sha.tgz --no-same-owner -C /opt/autodrafter && rm -f /tmp/deploy-$sha.tgz; fi" ||
  die "could not unpack the deploy files on $VM"

# Retried only when ssh itself failed (255). Any other code is deploy-roll.sh's
# own result, a completed rollback included, and running it again would take a
# second backup and swap; flock makes a retry wait for a run still going.
say "backing up, migrating and rolling $VM to $sha"
for attempt in 1 2 3; do
  status=0
  vm ssh "$VM" --command "sudo flock /opt/autodrafter/.deploy.lock bash /opt/autodrafter/scripts/deploy-roll.sh $sha $label" || status=$?
  [[ $status -eq 255 ]] || break
  echo "deploy-test: ssh to $VM failed before the deploy could start (attempt $attempt of 3)" >&2
  [[ $attempt -lt 3 ]] && sleep $((attempt * RETRY_SLEEP))
done
[[ $status -eq 0 ]] || die "deploy-roll.sh on $VM ended with $status; see its output above (it rolls back by itself)"
say "$VM now runs $sha ($label)"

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
