#!/usr/bin/env bash
#
# Sends each new MoreInLaw release to More-In-Philippines with nobody at the keyboard. Run every
# 15 minutes by ph-sync.timer on serverlan, as the autodeploy user, signed in to ngit with a
# More-In-Philippines co-maintainer's key.
#
# Each run reads the newest release tag (v*, the last one release.sh made) on the team
# repository. A release not sent before goes to that release's own to-philippines.sh, so the
# strip patch is always the one written for the code it strips. to-philippines.sh's exit 4 (a
# repository could not be read or the push was refused) is tried again up to PH_SYNC_MAX_TRIES
# times. Any other result is recorded, so a release whose strip no longer applies fails once,
# in the journal, and waits for a person to refresh the patch and cut a new release.
#
# Usage:
#   webrtc/scripts/philippines/auto-to-philippines.sh
#
# Settings: TEAM_REPO_URL (default the team repository), PH_SYNC_STATE (default
# ~/.local/state/ph-sync), PH_SYNC_MAX_TRIES (default 3), PH_NET_TIMEOUT (seconds, default 300,
# for each read of the team repository), and PH_SYNC_CMD, which replaces the release's
# to-philippines.sh for the tests.

set -euo pipefail

TEAM_REPO_URL="${TEAM_REPO_URL:-nostr://npub10s66qv7qjlrvpscqt87nguln2ug69d39j2qnk74agkgz07dswhvs0hw08v/relay.ngit.dev/MoreInLaw-Online}"
STATE="${PH_SYNC_STATE:-$HOME/.local/state/ph-sync}"
MAX_TRIES="${PH_SYNC_MAX_TRIES:-3}"
NET_TIMEOUT="${PH_NET_TIMEOUT:-300}"
die() { echo "auto-to-philippines: $*" >&2; exit 1; }
say() { echo "==> $*"; }

# Reading needs no signature, so the grasp server's plain git address avoids ngit here.
url="$TEAM_REPO_URL"
if [[ "$url" =~ ^nostr://([^/]+)/([^/]+)/(.+)$ ]]; then
  url="https://${BASH_REMATCH[2]}/${BASH_REMATCH[1]}/${BASH_REMATCH[3]}.git"
fi

mkdir -p "$STATE"
exec 9>"$STATE/lock"
flock -n 9 || { say "a run is still going; skipped"; exit 0; }

mirror="$STATE/mirror"
if [[ -d "$mirror/objects" ]]; then
  git -C "$mirror" remote set-url origin "$url"
  # Bounded so a relay that never answers fails this tick, recording nothing, instead of holding
  # the run until systemd kills it at TimeoutStartSec.
  timeout --kill-after=10 "$NET_TIMEOUT" git -C "$mirror" fetch -q --prune --prune-tags origin \
    || die "could not read $TEAM_REPO_URL within ${NET_TIMEOUT}s"
else
  # A half-made mirror would fail every later run.
  timeout --kill-after=10 "$NET_TIMEOUT" git clone -q --mirror "$url" "$mirror" 2>/dev/null \
    || { rm -rf -- "$mirror"; die "could not read $TEAM_REPO_URL within ${NET_TIMEOUT}s"; }
fi

tag="$(git -C "$mirror" for-each-ref --sort=-creatordate --count=1 --format='%(refname:short)' 'refs/tags/v*')"
[[ -n "$tag" ]] || { say "no release on $TEAM_REPO_URL yet; nothing to send"; exit 0; }
sha="$(git -C "$mirror" rev-parse "$tag^{commit}")"
[[ "$sha" != "$(cat "$STATE/released" 2>/dev/null || true)" ]] || exit 0

say "new release $tag ($sha)"
src="$STATE/src"
rm -rf -- "$src"
git -C "$mirror" worktree prune
git -C "$mirror" worktree add -q --detach "$src" "$sha"
cmd="${PH_SYNC_CMD:-$src/webrtc/scripts/philippines/to-philippines.sh}"
status=0
# The mirror was just fetched, so to-philippines.sh reads MoreInLaw's main from it, not a relay.
(cd "$src" && TEAM_REPO_URL="$mirror" "$cmd" --push "$tag") || status=$?
case $status in
  0) echo "$sha" >"$STATE/released"; say "sent $tag" ;;
  4) tried_sha="" tries=0
     read -r tried_sha tries <"$STATE/tries" 2>/dev/null || true
     [[ "$tried_sha" == "$sha" && "$tries" =~ ^[0-9]+$ ]] || tries=0
     tries=$((tries + 1))
     if [[ $tries -lt $MAX_TRIES ]]; then
       echo "$sha $tries" >"$STATE/tries"
       die "sending $tag failed before More-In-Philippines changed (try $tries of $MAX_TRIES); the next run tries again"
     fi
     echo "$sha" >"$STATE/released"
     die "sending $tag failed before More-In-Philippines changed (try $tries of $MAX_TRIES); gave up, the next release will be tried" ;;
  5) echo "$sha" >"$STATE/released"
     die "$tag could not be stripped or checked (above): refresh webrtc/scripts/philippines/strip and cut a new release" ;;
  *) echo "$sha" >"$STATE/released"
     die "sending $tag ended with $status; it will not be tried again (the next release will)" ;;
esac
