#!/usr/bin/env bash
# Pushes your work to gitworkshop as a pull request, refusing every step that
# would write to the team repository by accident. A branch named pr/<name>
# opens a pull request and any other name is a direct push, which stays public
# for good, so the checks live here instead of in habit. The same file is used
# by MoreInLaw Offline and Online; keep the copies identical.
#
# You commit on your own branch. push sends it, then moves its pull
# request twin up to it and pushes that. The twin is pr/<branch>-<YYYYMMDD>, made by
# the first push and reused while its pull request is open. Once the pull request
# is merged the next push makes a new dated twin and drops the merged one locally
# (a branch cannot be deleted on origin through nostr://, so that one stays).
# The branch you are on is your name, so nothing is configured.
#
# Usage:
#   scripts/pr.sh push [--force]
#       check, push your branch, move its twin up to it (making a dated one when
#       there is none or the last is merged) and push that. Stops before the
#       twin if origin refuses your branch. --force is for after an amend or
#       rebase and uses --force-with-lease on both branches.
#   scripts/pr.sh sync
#       merge origin's base branch into your branch, for after a maintainer
#       merged your pull request. Never pushes and never rewrites history.
#
# Exit codes: 0 done, 1 refused, 2 usage.
# The commit author check lives in hooks/pre-push; this only makes sure the
# hook is installed. PR_CHECK, PR_GUARD_SRC and PR_TODAY exist for the tests.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHECK="${PR_CHECK:-$HERE/check.sh}"
GUARD_SRC="${PR_GUARD_SRC:-$HERE/hooks/pre-push}"

usage() { echo "Usage: scripts/pr.sh push [--force] | sync" >&2; exit 2; }
refuse() { echo "pr.sh: $*" >&2; exit 1; }

clean_tree() { [[ -z "$(git status --porcelain)" ]] || refuse "uncommitted changes: commit or stash them first"; }

# The base differs per repository (main-dev or main), so it is read from origin.
base_branch() {
  local ref
  ref="$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null)" \
    || refuse "cannot tell the base branch: run git remote set-head origin --auto"
  echo "${ref#origin/}"
}

# Your own branch: not detached, not a pr/ branch, and never a shared branch,
# because pushing one of those is a direct push to the team repository.
own_branch() {
  local base="$1" b; b="$(git branch --show-current)"
  case "$b" in
    "" ) refuse "no branch checked out: switch to your own branch" ;;
    pr/*|main|main-dev|main-prod|"$base") refuse "on '$b': work on your own branch, not a pr/ or shared branch" ;;
  esac
  echo "$b"
}

# The newest local pr/<branch>, dated or not. Newest by version order, so a
# date suffix and a -2 on the same day both sort after what they follow.
current_twin() {
  git for-each-ref --format='%(refname:short)' refs/heads/pr/ \
    | grep -E "^pr/$1(-[0-9]{8}(-[0-9]+)?)?$" | sort -V | tail -1 || true
}

# A merged pull request keeps its name in ngit: pushing to that name again adds a
# revision to the merged one instead of opening a new one. So every pull request
# gets a branch name never used before, and a second one on the same day a suffix.
new_twin() {
  local name="pr/$1-${PR_TODAY:-$(date +%Y%m%d)}" n=1 base
  base="$name"
  while git show-ref --verify -q "refs/heads/$name" || git show-ref --verify -q "refs/remotes/origin/${name}"; do
    n=$((n + 1)); name="$base-$n"
  done
  echo "$name"
}

push() {
  local force=0
  for a in "$@"; do [[ "$a" == --force ]] && force=1 || usage; done

  local base b; base="$(base_branch)"; b="$(own_branch "$base")"
  clean_tree
  if ! cmp -s "$(git rev-parse --git-path hooks)/pre-push" "$GUARD_SRC"; then
    local root rel; root="$(git rev-parse --show-toplevel)"; rel="${GUARD_SRC#"$root"/}"
    cat >&2 <<EOF
pr.sh: the push guard is missing or out of date. Install it, then rerun:
  h="\$(git rev-parse --git-path hooks)"
  [ ! -e "\$h/pre-push" ] || grep -q '^# moreinlaw-push-guard' "\$h/pre-push" || mv "\$h/pre-push" "\$h/pre-push.previous"
  cp $rel "\$h/pre-push"
  chmod +x "\$h/pre-push"
EOF
    exit 1
  fi
  # Only the base: fetching your own branch would refresh origin/<branch> and
  # make --force-with-lease accept a remote that someone else moved.
  git fetch origin "$base"
  [[ -n "$(git rev-list -1 "origin/$base..HEAD")" ]] || refuse "$b has no commits beyond origin/$base"

  local twin merged="" fresh=0
  twin="$(current_twin "$b")"
  if [[ -n "$twin" ]] && git merge-base --is-ancestor "$twin" "origin/$base"; then
    merged="$twin"; twin=""
  fi
  if [[ -z "$twin" ]]; then
    twin="$(new_twin "$b")"; fresh=1
  elif [[ "$force" == 0 ]] && ! git merge-base --is-ancestor "$twin" "$b"; then
    refuse "$twin is not behind $b (amended or rebased?): rerun with --force"
  fi
  "$CHECK" || refuse "checks failed, nothing pushed"

  local own_lease=() pr_lease=()
  [[ "$force" == 1 ]] && own_lease=("--force-with-lease=$b")
  [[ "$force" == 1 && "$fresh" == 0 ]] && pr_lease=("--force-with-lease=$twin")

  git push -u "${own_lease[@]}" origin "refs/heads/$b:refs/heads/$b" \
    || refuse "origin did not accept $b; nothing was sent to $twin"
  git branch -f "$twin" "$b"
  git push -u "${pr_lease[@]}" origin "refs/heads/$twin:refs/heads/$twin" \
    || refuse "$b is pushed but $twin is not: rerun scripts/pr.sh push to send it"
  [[ -z "$merged" ]] || git branch -D "$merged" >/dev/null
  echo "pull request branch: $twin"
}

sync() {
  [[ "$#" == 0 ]] || usage
  local base b; base="$(base_branch)"; b="$(own_branch "$base")"
  clean_tree
  git fetch origin
  if git merge-base --is-ancestor "origin/$base" "$b"; then
    echo "$b is up to date with $base"
    return
  fi
  git merge --no-edit "origin/$base" \
    || refuse "merge conflicts: resolve them, commit, then run scripts/pr.sh push"
}

cmd="${1:-}"
[[ -n "$cmd" ]] || usage
shift
case "$cmd" in
  push) push "$@" ;;
  sync) sync "$@" ;;
  *) usage ;;
esac
