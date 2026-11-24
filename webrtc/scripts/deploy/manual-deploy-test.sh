#!/usr/bin/env bash
#
# Deploys the commit a maintainer picked with the deploy monitor's Deploy
# button to the test server: any commit of gitworkshop's main, the newest or
# an older one to go back to. The monitor has checked the maintainer's
# signature and written a request file; autodeploy-manual.path starts this,
# as autodeploy with test-deployer's key, whenever one lands. It takes one
# request per run, oldest first; the path unit starts it again while more wait.
#
# It runs deploy-test.sh as auto-deploy-test.sh does, under the same lock, so a
# press never deploys over the timer's deploy. deploy-test.sh still refuses a
# commit that is not on main, and one whose CI is not green unless the
# maintainer ticked "Deploy even if CI isn't green". Deploying the head of
# main also records it as handled, so the timer does not deploy it again; an
# older commit stays until the next new commit on main replaces it.
#
# Usage:
#   webrtc/scripts/deploy/manual-deploy-test.sh [--repo <nostr-url|folder>]
#
# Settings: DEPLOYMON_SPOOL (default /var/lib/deploymon/requests),
# MANUAL_LOCK_WAIT (seconds to wait for the timer's lock, default 60), and
# those of auto-deploy-test.sh.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy-lib.sh
source "$HERE/deploy-lib.sh"
STATE="${AUTODEPLOY_STATE:-$HOME/.local/state/autodeploy}"
SPOOL="${DEPLOYMON_SPOOL:-/var/lib/deploymon/requests}/deploy"
DEPLOY_CMD="${AUTODEPLOY_DEPLOY_CMD:-$HERE/deploy-test.sh}"
LOCK_WAIT="${MANUAL_LOCK_WAIT:-60}"

repo="$TEAM_REPO"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo) [[ $# -ge 2 ]] || die "--repo needs a value"; repo="$2"; shift 2 ;;
    *) die "usage: manual-deploy-test.sh [--repo <nostr-url|folder>]" ;;
  esac
done
require_repo "$repo"

# shellcheck disable=SC2012 # request files are named by hex event ids
req=$(ls -1tr -- "$SPOOL"/*.json 2>/dev/null | head -1) || true
[[ -n "$req" ]] || exit 0
body=$(cat -- "$req" 2>/dev/null || true)
# Removed before acting: a request that fails must not keep the path unit firing.
rm -f -- "$req"

jq -e '.action == "deploy-test"' >/dev/null 2>&1 <<<"$body" || die "ignored ${req##*/}, which is not a deploy request"
sha=$(jq -r '.sha // ""' <<<"$body")
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || die "ignored ${req##*/}: its commit id is not 40 hex characters"
# The name goes into the journal, which the monitor reads back line by line.
name=$(jq -r '.name // ""' <<<"$body" | tr -cd '[:alnum:] ._@-' | cut -c1-40)
skip_ci=()
skipped=""
if jq -e '.skip_ci == true' >/dev/null 2>&1 <<<"$body"; then
  skip_ci=(--skip-ci)
  skipped=", CI check skipped"
fi

# Said before the lock, so a press refused below still shows on the page with its commit.
say "deploying $sha by hand for ${name:-someone}$skipped"
mkdir -p "$STATE"
exec 9>"$STATE/lock"
# The timer holds the lock for seconds when nothing is new, and for a whole
# deploy otherwise; a press should outlast the first and not wait out the second.
flock -w "$LOCK_WAIT" 9 || die "another deploy is running; press Deploy again when it has finished"

status=0
GITWORKSHOP_CACHE="${GITWORKSHOP_CACHE:-$STATE/mirror}" DEPLOY_AS_SELF=1 \
  "$DEPLOY_CMD" --repo "$repo" --no-chunks "${skip_ci[@]}" "$sha" || status=$?
case $status in
  0) head=$(git ls-remote "$(git_url_of "$repo")" refs/heads/main 2>/dev/null | cut -f1) || true
     [[ "$head" != "$sha" ]] || echo "$sha" >"$STATE/deployed"
     say "deployed $sha" ;;
  3) die "$sha has no green CI result from a maintainer-directed run; nothing was deployed (tick \"Deploy even if CI isn't green\" to deploy it anyway)" ;;
  4) die "deploying $sha failed before the server was touched; press Deploy again to retry" ;;
  *) die "deploying $sha ended with $status; the test server may be part-way" ;;
esac
