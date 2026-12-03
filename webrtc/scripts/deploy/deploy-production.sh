#!/usr/bin/env bash
#
# Puts one commit of gitworkshop's main on the PRODUCTION server, from a
# maintainer's own machine, in place of GitHub's former Deploy production
# workflow (AD.3 in
# webrtc/docs/gitworkshop/GITWORKSHOP_MIGRATION_REQUIREMENTS.md). Production
# never updates on its own; this is the only way onto it. An older commit is
# production's rollback.
#
# Usage:
#   webrtc/scripts/deploy/deploy-production.sh [--repo <nostr-url|folder>] [--no-chunks] [--no-tag] <commit-id>
#
#   --repo       the gitworkshop repository, TEAM_REPO by default
#   --no-chunks  skip the upload of the chunks MoreInLaw - Offline's drafting
#                helper searches (useful for an urgent rollback)
#   --no-tag     skip auto-bumping the vX.Y.Z release tag on forward deploys
#
# Nothing is built, so production only ever runs what the test server ran: it
# refuses a commit that is not on gitworkshop's main, that predates
# production support, or whose four images are not in Artifact Registry. Then
# it asks you to type the production VM's name, sends that commit's own
# production deploy files, runs deploy-roll.sh on the VM (backup, migrate,
# roll, health check, rollback), bumps the patch release tag (vX.Y.Z -> vX.Y.Z+1)
# and labels the four images on forward deploys (unless --no-tag), and syncs
# the code chunks unless --no-chunks is given or the chunked source is
# unchanged since latest.json.
#
# Settings: those of deploy-lib.sh, except the VM: PROD_VM_NAME and
# PROD_VM_ZONE, never the test server's VM_NAME and VM_ZONE, so neither script
# can reach the other's server by accident, plus CHUNK_BUCKET unless
# --no-chunks.

set -euo pipefail

# shellcheck source=deploy-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/deploy-lib.sh"
VM="${PROD_VM_NAME:-}"
ZONE="${PROD_VM_ZONE:-}"
CHUNK_BUCKET="${CHUNK_BUCKET:-}"
CHUNKED_SOURCE=(webrtc/src-rust/src webrtc/src webrtc/code-chunker webrtc/scripts/chunker.sh)

repo="$TEAM_REPO" chunks=1 auto_tag=1
while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo) [[ $# -ge 2 ]] || die "--repo needs a value"; repo="$2"; shift 2 ;;
    --no-chunks) chunks=0; shift ;;
    --no-tag) auto_tag=0; shift ;;
    -*) die "unknown option $1" ;;
    *) break ;;
  esac
done
[[ $# -eq 1 ]] || die "usage: deploy-production.sh [--repo <nostr-url|folder>] [--no-chunks] [--no-tag] <commit-id>"
require_commit_id "$1"
require_repo "$repo"
require_settings AR_HOST GCP_DEPLOY_SA GCP_PROJECT PROD_VM_NAME PROD_VM_ZONE
[[ $chunks -eq 0 ]] || require_settings CHUNK_BUCKET
require_tools git gcloud
[[ $chunks -eq 0 ]] || require_tools jq
require_sign_in

WORK="$(mktemp -d "${TMPDIR:-/tmp}/deploy-production.XXXXXXXX")"
trap 'rm -rf -- "$WORK"' EXIT

clone_gitworkshop "$repo" "$WORK/src"
cd "$WORK/src"
sha=$(commit_on_main "$1" "$repo") || exit 1
# Commits from before the production prep have no load-balancer Caddy config,
# no clean database file and no bundle script.
git cat-file -e "$sha:webrtc/scripts/make-deploy-bundle.sh" 2>/dev/null ||
  die "$sha predates production support (no webrtc/scripts/make-deploy-bundle.sh); production is untouched"
git checkout -q --detach "$sha"

next_tag=""
npub=""
if [[ $auto_tag -eq 1 ]]; then
  existing_tag=$(git tag --points-at "$sha" --list 'v[0-9]*' --sort=-v:refname | head -n1 || true)
  existing_test=$(git tag --points-at "$sha" --list 'test-v[0-9]*' --sort=-v:refname | head -n1 || true)
  latest_ver=$(highest_version_tag)
  if [[ -n "$existing_tag" ]]; then
    say "$sha is already tagged $existing_tag; not creating a new tag"
  elif [[ -n "$existing_test" ]]; then
    next_tag="${existing_test#test-}"
    npub=$(git config nostr.npub || true)
    [[ "$npub" == npub1* ]] ||
      die "no nostr.npub in your git config; the release tag $next_tag is signed off as your npub, never your name (pass --no-tag to skip tagging)"
  elif [[ -n "$latest_ver" ]] && is_older_than_version "$sha" "$latest_ver"; then
    say "$sha is older than $latest_ver (rollback); not creating a new tag"
  elif [[ "$latest_ver" =~ ^v([0-9]+)\.([0-9]+)\.([0-9]+)$ ]]; then
    next_tag="v${BASH_REMATCH[1]}.${BASH_REMATCH[2]}.$((BASH_REMATCH[3] + 1))"
    npub=$(git config nostr.npub || true)
    [[ "$npub" == npub1* ]] ||
      die "no nostr.npub in your git config; the release tag $next_tag is signed off as your npub, never your name (pass --no-tag to skip tagging)"
  fi
fi

if [[ -n "$next_tag" ]]; then
  label="$next_tag"
else
  label=$(release_label "$sha") || exit 1
fi

act_as_cd_deployer
for image in backend web yjs peerjs; do
  gcloud artifacts docker images describe "$AR_HOST/$image:$sha" --project="$GCP_PROJECT" --quiet >/dev/null 2>&1 ||
    die "$AR_HOST/$image:$sha is not in the registry. Deploy the commit to the test server first, or pick a newer commit (the registry keeps the last 10 of each image). Production is untouched"
done
say "all four images for $sha are in the registry"

# Typed, not a y/N: a stray Enter or a pasted "yes" must not reach the live site.
printf 'Type %s to put %s (%s) on the live site: ' "$VM" "$sha" "$label"
answer=""
read -r answer || true
[[ "$answer" == "$VM" ]] || die "you did not type $VM; production is untouched"

check_vm_login
bash webrtc/scripts/make-deploy-bundle.sh "$WORK/deploy-$sha.tgz" production
retry vm scp "$WORK/deploy-$sha.tgz" "$VM:/tmp/" || die "could not copy the deploy files; production is untouched"
retry vm ssh "$VM" --command "if [ -f /tmp/deploy-$sha.tgz ]; then sudo tar xzf /tmp/deploy-$sha.tgz --no-same-owner -C /opt/autodrafter && rm -f /tmp/deploy-$sha.tgz; fi" ||
  die "could not unpack the deploy files on $VM"

roll_vm "$sha" "$label"

if [[ -n "$next_tag" ]]; then
  for image in backend web yjs peerjs; do
    gcloud artifacts docker tags add "$AR_HOST/$image:$sha" "$AR_HOST/$image:$next_tag" --project="$GCP_PROJECT" --quiet ||
      die "production is on $sha, but could not label $AR_HOST/$image:$sha as $next_tag; tag $next_tag was not pushed"
  done
  version="${next_tag#v}"
  title="MoreInLaw $version"
  notes=""
  if [[ -f webrtc/scripts/release-notes.sh ]]; then
    notes=$(bash webrtc/scripts/release-notes.sh "$next_tag" "$sha" | grep -v '^\*\*Full changelog\*\*')
  fi
  if [[ -n "$notes" ]]; then
    GIT_COMMITTER_NAME="$npub" GIT_COMMITTER_EMAIL="$npub" git tag -a "$next_tag" -m "$title" -m "$notes" "$sha"
  else
    GIT_COMMITTER_NAME="$npub" GIT_COMMITTER_EMAIL="$npub" git tag -a "$next_tag" -m "$title" "$sha"
  fi
  git push -q origin "refs/tags/$next_tag"
  say "tagged $sha as $next_tag ($title)"
fi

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
