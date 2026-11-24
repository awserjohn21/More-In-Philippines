#!/usr/bin/env bash
#
# Deploys each new commit of gitworkshop's main to the test server once its
# ngit-ci result is green: the automatic half of AD.1, until option B or C
# replaces it (webrtc/docs/gitworkshop/GITWORKSHOP_MIGRATION_REQUIREMENTS.md).
# Run every few minutes by a systemd timer on the mini PC, as the
# `autodeploy` user, signed in with test-deployer's key; production is out
# of that account's reach and stays a manual deploy.
#
# Usage:
#   webrtc/scripts/deploy/auto-deploy-test.sh [--repo <nostr-url|folder>]
#
# Each run reads the head of main. A commit not tried before goes to
# deploy-test.sh --no-chunks (test-deployer cannot write the chunk bucket).
# deploy-test.sh's exit 3 (no green CI yet) records nothing, so the next run
# tries again. Its exit 4 (failed before the server was touched) is tried
# again up to AUTODEPLOY_MAX_TRIES times. Any other result is recorded, so a
# broken commit is deployed once, not every few minutes.
#
# Settings: AUTODEPLOY_STATE (default ~/.local/state/autodeploy),
# AUTODEPLOY_MAX_TRIES (default 3), and those of deploy-lib.sh and
# deploy-test.sh.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy-lib.sh
source "$HERE/deploy-lib.sh"
STATE="${AUTODEPLOY_STATE:-$HOME/.local/state/autodeploy}"
DEPLOY_CMD="${AUTODEPLOY_DEPLOY_CMD:-$HERE/deploy-test.sh}"
MAX_TRIES="${AUTODEPLOY_MAX_TRIES:-3}"

repo="$TEAM_REPO"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo) [[ $# -ge 2 ]] || die "--repo needs a value"; repo="$2"; shift 2 ;;
    *) die "usage: auto-deploy-test.sh [--repo <nostr-url|folder>]" ;;
  esac
done
require_repo "$repo"

mkdir -p "$STATE"
exec 9>"$STATE/lock"
flock -n 9 || { say "a run is still going; skipped"; exit 0; }

head=$(git ls-remote "$(git_url_of "$repo")" refs/heads/main 2>/dev/null | cut -f1) || true
[[ "$head" =~ ^[0-9a-f]{40}$ ]] || die "could not read main of $repo"
done_sha=$(cat "$STATE/deployed" 2>/dev/null || true)
[[ "$head" != "$done_sha" ]] || exit 0

say "new commit on main: $head"
status=0
# While a commit's CI is red, every run deploys it again; the mirror keeps
# that to a fetch instead of a full clone every few minutes.
GITWORKSHOP_CACHE="${GITWORKSHOP_CACHE:-$STATE/mirror}" DEPLOY_AS_SELF=1 \
  "$DEPLOY_CMD" --repo "$repo" --no-chunks "$head" || status=$?
case $status in
  0) echo "$head" >"$STATE/deployed"; say "deployed $head" ;;
  3) say "$head has no green CI result yet; trying again next run" ;;
  4) tried_sha="" tries=0
     read -r tried_sha tries <"$STATE/tries" 2>/dev/null || true
     [[ "$tried_sha" == "$head" && "$tries" =~ ^[0-9]+$ ]] || tries=0
     tries=$((tries + 1))
     if [[ $tries -lt $MAX_TRIES ]]; then
       echo "$head $tries" >"$STATE/tries"
       die "deploying $head failed before the server was touched (try $tries of $MAX_TRIES); the next run tries again"
     fi
     echo "$head" >"$STATE/deployed"
     die "deploying $head failed before the server was touched (try $tries of $MAX_TRIES); gave up, a new commit will be tried" ;;
  *) echo "$head" >"$STATE/deployed"
     die "deploying $head ended with $status; it will not be tried again (a new commit will)" ;;
esac
