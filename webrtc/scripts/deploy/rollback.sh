#!/usr/bin/env bash
#
# Puts the test server back on an earlier commit of gitworkshop's main, from a
# maintainer's own machine: what .github/workflows/rollback.yaml does, for
# after the move to gitworkshop (AD.1 in
# webrtc/docs/gitworkshop/GITWORKSHOP_MIGRATION_REQUIREMENTS.md). For anything
# deploy-roll.sh's own health check did not catch. Production has no separate
# rollback: deploy-production.sh with an older commit is one.
#
# Usage:
#   webrtc/scripts/deploy/rollback.sh [--repo <nostr-url|folder>] <commit-id>
#
#   --repo  the gitworkshop repository, TEAM_REPO by default
#
# Nothing is built: it refuses a commit that is not on gitworkshop's main, or
# whose four images are gone from Artifact Registry (its cleanup keeps the 10
# most recent of each), then runs the deploy-roll.sh already on the VM, which
# takes a backup first. Migrations are a no-op: a rollback never undoes schema.
#
# Settings: those of deploy-lib.sh.

set -euo pipefail

# shellcheck source=deploy-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/deploy-lib.sh"

repo="$TEAM_REPO"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo) [[ $# -ge 2 ]] || die "--repo needs a value"; repo="$2"; shift 2 ;;
    -*) die "unknown option $1" ;;
    *) break ;;
  esac
done
[[ $# -eq 1 ]] || die "usage: rollback.sh [--repo <nostr-url|folder>] <commit-id>"
require_commit_id "$1"
require_repo "$repo"
require_settings AR_HOST GCP_DEPLOY_SA GCP_PROJECT VM_NAME VM_ZONE
require_tools git gcloud
require_sign_in

WORK="$(mktemp -d "${TMPDIR:-/tmp}/rollback.XXXXXXXX")"
trap 'rm -rf -- "$WORK"' EXIT

# The clone only names the commit and its release label. CI is not asked
# again: the images exist because deploy-test.sh found it green.
clone_gitworkshop "$repo" "$WORK/src"
cd "$WORK/src"
sha=$(commit_on_main "$1" "$repo") || exit 1
label=$(release_label "$sha") || exit 1
say "rolling back to $sha ($label)"

act_as_cd_deployer
for image in backend web yjs peerjs; do
  gcloud artifacts docker images describe "$AR_HOST/$image:$sha" --project="$GCP_PROJECT" --quiet >/dev/null 2>&1 ||
    die "$AR_HOST/$image:$sha is no longer in the registry (it keeps the last 10 of each image); pick a newer commit. The server is untouched"
done
say "all four images for $sha are in the registry"

# No deploy files are sent, as in rollback.yaml: the roll runs with the ones
# the newest deploy left on the VM.
check_vm_login
roll_vm "$sha" "$label"
