#!/usr/bin/env bash
# Starts and pushes a gitworkshop pull request, refusing every step that would
# write to the team repository by accident. A branch named pr/<name> opens a
# pull request and any other name is a direct push, which stays public for
# good, so the checks live here instead of in habit. The same file is used by
# MoreInLaw Offline and Online; keep the copies identical.
#
# The flow is: work on your own branch, push it, then bring pr/<name> up to it
# and push that. start makes both branches, push does the rest.
#
# Usage:
#   scripts/pr.sh start <feature> [--new]
#       <owner>-<feature> and pr/<owner>-<feature>, both from origin's base
#       branch, and leaves you on <owner>-<feature>. <owner> is
#       `git config pr.owner` (set once per clone, a name you choose) and
#       <feature> is kebab-case, at most 20 characters. Exits 3 when the
#       branch you are on has work the base branch lacks: ask the developer
#       whether to keep going on it, and rerun with --new only if they say so.
#   scripts/pr.sh push [--force]
#       check, push your branch, move pr/<name> up to it and push that. Stops
#       before pr/ if origin refuses your branch. --force is for after an
#       amend or rebase and uses --force-with-lease on both branches.
#
# Exit codes: 0 done, 1 refused, 2 usage, 3 the branch you are on is still open.
# The commit author check lives in hooks/pre-push; this only makes sure the
# hook is installed. PR_CHECK and PR_GUARD_SRC exist for the tests.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHECK="${PR_CHECK:-$HERE/check.sh}"
GUARD_SRC="${PR_GUARD_SRC:-$HERE/hooks/pre-push}"
KEBAB='^[a-z0-9]+(-[a-z0-9]+)*$'

usage() { echo "Usage: scripts/pr.sh start <feature> [--new] | push [--force]" >&2; exit 2; }
refuse() { echo "pr.sh: $*" >&2; exit 1; }

clean_tree() { [[ -z "$(git status --porcelain)" ]] || refuse "uncommitted changes: commit or stash them first"; }

# The base differs per repository (main-dev or main), so it is read from origin.
base_branch() {
  local ref
  ref="$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null)" \
    || refuse "cannot tell the base branch: run git remote set-head origin --auto"
  echo "${ref#origin/}"
}

have() { git show-ref --verify -q "$1"; }

start() {
  local feature="${1:-}" new=0
  [[ "$feature" =~ $KEBAB && ${#feature} -le 20 ]] || usage
  shift
  for a in "$@"; do [[ "$a" == --new ]] && new=1 || usage; done

  local owner; owner="$(git config --get pr.owner || true)"
  [[ "$owner" =~ $KEBAB ]] || refuse "choose your name once: git config pr.owner <the-name-you-choose>, lower case with dashes, for example alice"
  local name="$owner-$feature" base; base="$(base_branch)"

  clean_tree
  git fetch origin
  local cur own; cur="$(git branch --show-current)"; own="${cur#pr/}"
  if [[ "$new" == 0 && -n "$own" && "$own" != "$base" ]] && have "refs/heads/$own" && have "refs/heads/pr/$own" \
    && ! git merge-base --is-ancestor "$own" "origin/$base"; then
    echo "$own still has work $base lacks (pr/$own is its pull request); rerun with --new to start another" >&2
    exit 3
  fi
  for ref in "refs/heads/$name" "refs/heads/pr/$name" "refs/remotes/origin/$name" "refs/remotes/origin/pr/$name"; do
    ! have "$ref" || refuse "${ref#refs/*/} already exists"
  done

  git branch --no-track "pr/$name" "origin/$base"
  git switch --no-track -c "$name" "origin/$base"
  echo "On $name. Commit, then: scripts/pr.sh push"
}

push() {
  local force=0
  for a in "$@"; do [[ "$a" == --force ]] && force=1 || usage; done

  local base b; base="$(base_branch)"; b="$(git branch --show-current)"
  [[ -n "$b" && "$b" != pr/* && "$b" != "$base" ]] \
    || refuse "on '${b:-no branch}': work on your own branch, not a pr/ branch or $base"
  have "refs/heads/pr/$b" || refuse "there is no pr/$b: run scripts/pr.sh start <feature> first"
  clean_tree
  if ! cmp -s "$(git rev-parse --git-path hooks)/pre-push" "$GUARD_SRC"; then
    local root rel; root="$(git rev-parse --show-toplevel)"; rel="${GUARD_SRC#"$root"/}"
    cat >&2 <<EOF
pr.sh: the push guard is missing or out of date. Install it, then rerun:
  h="\$(git rev-parse --git-path hooks)"
  [ -e "\$h/pre-push.previous" ] || [ ! -e "\$h/pre-push" ] || mv "\$h/pre-push" "\$h/pre-push.previous"
  cp $rel "\$h/pre-push"
  chmod +x "\$h/pre-push"
EOF
    exit 1
  fi
  [[ -n "$(git rev-list -1 "origin/$base..HEAD")" ]] || refuse "$b has no commits beyond origin/$base"
  if [[ "$force" == 0 ]] && ! git merge-base --is-ancestor "pr/$b" "$b"; then
    refuse "pr/$b is not behind $b (amended or rebased?): rerun with --force"
  fi
  "$CHECK" || refuse "checks failed, nothing pushed"

  local own_lease=() pr_lease=()
  [[ "$force" == 1 ]] && { own_lease=("--force-with-lease=$b"); pr_lease=("--force-with-lease=pr/$b"); }

  git push -u "${own_lease[@]}" origin "refs/heads/$b:refs/heads/$b" \
    || refuse "origin did not accept $b; nothing was sent to pr/$b"
  git branch -f "pr/$b" "$b"
  git push -u "${pr_lease[@]}" origin "refs/heads/pr/$b:refs/heads/pr/$b" \
    || refuse "$b is pushed but pr/$b is not: rerun scripts/pr.sh push to send it"
}

cmd="${1:-}"
[[ -n "$cmd" ]] || usage
shift
case "$cmd" in
  start) start "$@" ;;
  push) push "$@" ;;
  *) usage ;;
esac
