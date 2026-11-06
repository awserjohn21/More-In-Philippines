#!/usr/bin/env bash
#
# Makes `git log` and `git blame` in this clone run through the first commit
# into the old GitHub history. It fetches the branch `history` that
# import-history.sh published and grafts it under the single commit with
# `git replace`, which lives only in this clone's .git: nothing is committed or
# pushed, and no branch moves. Safe to run again, after `history` was updated
# too. Undo with: git replace -d <single commit id>.
#
# Usage (inside a clone):
#   webrtc/scripts/gitworkshop/attach-history.sh [<remote> [<branch>]]
#
# The single commit is this clone's only root commit, read without replace
# refs, so a clone that is already attached finds it again.

set -euo pipefail

die() { echo "attach-history: $*" >&2; exit 1; }
remote="${1:-origin}" branch="${2:-history}"

roots="$(git --no-replace-objects rev-list --max-parents=0 "refs/remotes/$remote/main" 2>/dev/null \
  || git --no-replace-objects rev-list --max-parents=0 HEAD)"
[[ "$(wc -l <<<"$roots")" == 1 ]] || die "found more than one root commit, so this is not the single-commit repository"
root="$roots"

git fetch -q "$remote" "+refs/heads/$branch:refs/remotes/$remote/$branch" \
  || die "could not fetch $branch from $remote; has import-history.sh published it?"
tip="$(git rev-parse "refs/remotes/$remote/$branch")"

[[ "$(git rev-parse "$tip^{tree}")" == "$(git rev-parse "$root^{tree}")" ]] \
  || die "the files differ between $remote/$branch and the first commit ${root:0:8}, so this history belongs to another repository"

git replace -f --graft "$root" "$tip"
echo "Attached: ${root:0:8} now has the old history behind it, $(git rev-list --count "$root") commits from there. Undo: git replace -d ${root:0:8}"
