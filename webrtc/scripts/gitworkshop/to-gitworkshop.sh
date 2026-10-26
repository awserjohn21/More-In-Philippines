#!/usr/bin/env bash
#
# The only way to send MoreInLaw - Online to gitworkshop. It sends one commit with no
# history, with the made-up dump.sql and Postman collections from
# webrtc/ci/ngit/ in place of the real ones, and only if
# check-no-real-data.py finds nothing real in it. GitHub is never touched:
# the commit is built in a throwaway repository, no ref here moves, and any
# destination but a nostr:// URL or a local folder is refused.
#
# Usage:
#   webrtc/scripts/gitworkshop/to-gitworkshop.sh [--push [--replace]] <nostr-url|folder> [<rev>]
#
#   <rev>      what to copy, main by default; with --push, a main that is
#              not origin's main is refused
#   --push     send it to the destination's main; without it, only build,
#              check and report
#   --replace  force the push: every run makes a new commit with no parent,
#              so pushing again to the same repository needs it
#
# The real files the guard compares against are GITWORKSHOP_REAL_DUMP and
# GITWORKSHOP_REAL_POSTMAN, else this clone's own (lib/real-sources.sh).
# The files in leave-out.txt (or GITWORKSHOP_LEAVE_OUT) are not sent.
# Afterwards, verify-gitworkshop.sh clones the destination back and checks it.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# More In Law's team npub, the single commit's author (GD.2).
TEAM_NPUB="npub10s66qv7qjlrvpscqt87nguln2ug69d39j2qnk74agkgz07dswhvs0hw08v"
die() { echo "to-gitworkshop: $*" >&2; exit 1; }
source "$HERE/lib/real-sources.sh"

push=0 replace=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --push) push=1; shift ;;
    --replace) replace=1; shift ;;
    -*) die "unknown option $1" ;;
    *) break ;;
  esac
done
[[ $# -ge 1 && $# -le 2 ]] || die "usage: to-gitworkshop.sh [--push [--replace]] <nostr-url|folder> [<rev>]"
dest="$1" rev="${2:-main}"
case "$dest" in
  nostr://*) ;;
  /*|./*|../*) [[ -d "$dest" ]] || die "no repository at $dest"; dest="$(cd "$dest" && pwd)" ;;
  *) die "refusing $dest: only a nostr:// URL or a local folder, never GitHub or another forge" ;;
esac
[[ "$replace" == 0 || "$push" == 1 ]] || die "--replace only makes sense with --push"

source_commit="$(git rev-parse --verify -q "$rev^{commit}")" || die "cannot read $rev"

# The one commit can only be replaced by force, so a main that missed recent
# merges must not slip out. ls-remote reads origin without moving any ref; a
# clone without an origin has nothing to compare with.
if [[ $# -eq 1 ]] && git remote get-url origin >/dev/null 2>&1; then
  stale=""
  if origin_main="$(git ls-remote --exit-code origin refs/heads/main 2>/dev/null | cut -f1)" && [[ -n "$origin_main" ]]; then
    [[ "$origin_main" == "$source_commit" ]] ||
      stale="main here is ${source_commit:0:8} but origin's main is ${origin_main:0:8}"
  else
    stale="could not read origin's main"
  fi
  if [[ -n "$stale" ]]; then
    [[ "$push" == 0 ]] || die "$stale, so nothing was sent. Update main (git pull --ff-only), or name the commit to copy"
    echo "warning: $stale; --push would refuse"
  fi
fi
top="$(git rev-parse --show-toplevel)"

copy="$(mktemp -d)"
trap 'rm -rf -- "$copy"' EXIT
# Not bare: git-remote-nostr refuses to push from a bare repository.
git init -q "$copy"
# Borrows this clone's objects, so the export and the diff below copy nothing.
echo "$(cd "$(git rev-parse --git-common-dir)" && pwd)/objects" >"$copy/.git/objects/info/alternates"
# checkout-index, not git archive: archive applies .gitattributes'
# export-ignore and export-subst, so the copy could differ from <rev>.
GIT_INDEX_FILE="$copy/.git/source-index" git read-tree "$source_commit"
GIT_INDEX_FILE="$copy/.git/source-index" git checkout-index -a --prefix="$copy/"
rm -f "$copy/.git/source-index"

ngit="$copy/webrtc/ci/ngit"
[[ -f "$ngit/db/dump.sql" && -d "$ngit/postman/collections" ]] \
  || die "$rev has no made-up copies in webrtc/ci/ngit, so nothing was sent"
resolve_real_sources "$top" "$ngit" || die "$REAL_SOURCES_ERROR"

shopt -s nullglob
for real in "$copy"/webrtc/postman/collections/*.json; do
  name="$(basename "$real")"
  [[ -f "$ngit/postman/collections/$name" ]] \
    || die "webrtc/postman/collections/$name has no made-up copy in webrtc/ci/ngit, so nothing was sent"
done
mkdir -p "$copy/webrtc/db" "$copy/webrtc/postman/collections"
cp "$ngit/db/dump.sql" "$copy/webrtc/db/dump.sql"
cp "$ngit"/postman/collections/*.json "$copy/webrtc/postman/collections/"

# Files that stay on GitHub until migration day (C17) but never go to
# gitworkshop. Exact paths, not patterns: a backup nobody listed must still
# stop the guard rather than be dropped without a decision.
leave_out_list="${GITWORKSHOP_LEAVE_OUT:-$HERE/leave-out.txt}"
left_out=()
if [[ -f "$leave_out_list" ]]; then
  while IFS= read -r path || [[ -n "$path" ]]; do
    [[ -z "$path" || "$path" == \#* ]] && continue
    [[ "$path" != /* && "/$path/" != */../* ]] \
      || die "leave-out list $leave_out_list names $path, outside the copy, so nothing was sent"
    [[ -f "$copy/$path" ]] || continue
    rm -f -- "$copy/$path"
    left_out+=("$path")
    echo "left out: $path"
  done <"$leave_out_list"
fi

echo "Checking the copy of $rev for real data"
run_guard "$HERE" "$copy" || die "the copy holds real data (above), so nothing was sent"

# -f: a tracked file that .gitignore matches must still go in.
git -C "$copy" add -A -f
tree="$(git -C "$copy" write-tree)"
# Only the swapped files may differ from <rev>: any other change means the
# export or git add altered a file (a filter, a line ending), and the guard
# checked something other than what <rev> holds.
changed="$(git -C "$copy" diff-tree -r --name-only "$source_commit^{tree}" "$tree" \
  | grep -Ev '^webrtc/(db/dump\.sql|postman/collections/[^/]+\.json)$' \
  | grep -vxF -f <(printf '%s\n' "${left_out[@]}") || true)"
[[ -z "$changed" ]] || die "the copy differs from $rev beyond the made-up files, so nothing was sent:"$'\n'"$changed"

when="$(date -u +%s) +0000"
commit="$(GIT_AUTHOR_NAME="$TEAM_NPUB" GIT_AUTHOR_EMAIL="$TEAM_NPUB" GIT_AUTHOR_DATE="$when" \
          GIT_COMMITTER_NAME="$TEAM_NPUB" GIT_COMMITTER_EMAIL="$TEAM_NPUB" GIT_COMMITTER_DATE="$when" \
          git -C "$copy" commit-tree --no-gpg-sign -m "chore: start from one commit" "$tree")"
git -C "$copy" update-ref refs/heads/main "$commit"
echo "$rev (${source_commit:0:8}) -> one commit $commit, tree ${tree:0:8}"

if [[ "$push" == 0 ]]; then
  echo "Nothing sent. Run again with --push to publish to $dest."
  exit 0
fi
force=()
[[ "$replace" == 0 ]] || { force=(--force); echo "Replacing what $dest holds, by force."; }
git -C "$copy" push -q "${force[@]}" "$dest" "$commit:refs/heads/main" \
  || die "$dest refused the commit and nothing changed there. A non-fast-forward means it already holds a commit: use --replace to overwrite a test repository."
echo "Sent $commit to $dest. Check it with verify-gitworkshop.sh $dest"
