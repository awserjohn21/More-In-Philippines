#!/usr/bin/env bash
#
# Puts one commit of gitworkshop's main on the PRODUCTION server, from a
# maintainer's own machine: what .github/workflows/deploy-production.yaml does,
# for after the move to gitworkshop (AD.3 in
# webrtc/docs/gitworkshop/GITWORKSHOP_MIGRATION_REQUIREMENTS.md). Production
# never updates on its own; this is the only way onto it. An older commit is
# production's rollback.
#
# Usage:
#   webrtc/scripts/deploy/deploy-production.sh [--repo <nostr-url|folder>] <commit-id>
#
#   --repo  the gitworkshop repository, TEAM_REPO by default
#
# Nothing is built, so production only ever runs what the test server ran: it
# refuses a commit that is not on gitworkshop's main, that predates
# production support, or whose four images are not in Artifact Registry. Then
# it asks you to type the production VM's name, sends that commit's own
# production deploy files and runs deploy-roll.sh on the VM (backup, migrate,
# roll, health check, rollback).
#
# Settings: those of deploy-lib.sh, except the VM: PROD_VM_NAME and
# PROD_VM_ZONE, never the test server's VM_NAME and VM_ZONE, so neither script
# can reach the other's server by accident.

set -euo pipefail

# shellcheck source=deploy-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/deploy-lib.sh"
VM="${PROD_VM_NAME:-}"
ZONE="${PROD_VM_ZONE:-}"

repo="$TEAM_REPO"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo) [[ $# -ge 2 ]] || die "--repo needs a value"; repo="$2"; shift 2 ;;
    -*) die "unknown option $1" ;;
    *) break ;;
  esac
done
[[ $# -eq 1 ]] || die "usage: deploy-production.sh [--repo <nostr-url|folder>] <commit-id>"
require_commit_id "$1"
require_repo "$repo"
require_settings AR_HOST GCP_DEPLOY_SA GCP_PROJECT PROD_VM_NAME PROD_VM_ZONE
require_tools git gcloud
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
label=$(release_label "$sha") || exit 1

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
