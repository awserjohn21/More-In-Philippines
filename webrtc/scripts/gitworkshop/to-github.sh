#!/usr/bin/env bash
#
# Mirrors a gitworkshop branch to GitHub, the way back from to-gitworkshop.sh
# (GD.5, GP.6). Both start from the same single team commit on migration day;
# each commit made on gitworkshop after it reaches GitHub with every listed
# npub turned into the developer's GitHub account (lib/restore-identities.py),
# and an npub the authors file does not list goes through as an npub, named
# on the way. The copy is built in a throwaway repository beside this clone,
# so no ref here moves. It never forces: a copy that does not fast-forward
# GitHub's branch is refused before anything is sent. Without --push it only
# reports.
#
# Usage:
#   webrtc/scripts/gitworkshop/to-github.sh [--push] [--onto <github-branch>] <source> <github-url> <branch>[:<github-branch>]
#
#   <source>      the gitworkshop repository (nostr://), or a local path
#   <github-url>  https://github.com/..., git@github.com:..., or a local path
#   --onto        the GitHub branch a new <github-branch> starts from, such as
#                 main for a scratch branch; ignored once it exists
#
# Who becomes which GitHub account comes from webrtc/gitworkshop-authors.txt
# (or $GITWORKSHOP_AUTHORS), gitignored; see gitworkshop-authors.example.txt.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
die() { echo "to-github: $*" >&2; exit 1; }
local_repo() { [[ -d "$1" ]] || die "no repository at $1"; cd "$1" && pwd; }

push=0 onto=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --push) push=1; shift ;;
    --onto) [[ $# -ge 2 ]] || die "--onto needs a branch"; onto="$2"; shift 2 ;;
    -*) die "unknown option $1" ;;
    *) break ;;
  esac
done
[[ $# == 3 ]] || die "usage: to-github.sh [--push] [--onto <github-branch>] <source> <github-url> <branch>[:<github-branch>]"
src="$1" dest="$2" branch="${3%%:*}" target="${3#*:}"
target="${target#refs/heads/}"

case "$src" in
  nostr://*) ;;
  /*|./*|../*) src="$(local_repo "$src")" ;;
  *) die "refusing source $src: only a nostr:// URL or a local path" ;;
esac
case "$dest" in
  https://github.com/*|git@github.com:*|ssh://git@github.com/*) ;;
  /*|./*|../*) dest="$(local_repo "$dest")" ;;
  *) die "refusing $dest: only GitHub or a local path" ;;
esac

AUTHORS="${GITWORKSHOP_AUTHORS:-$HERE/../../gitworkshop-authors.txt}"
[[ -f "$AUTHORS" ]] || die "no authors file at $AUTHORS; copy webrtc/gitworkshop-authors.example.txt and fill it in"
export GITWORKSHOP_AUTHORS="$AUTHORS"

copy="$(mktemp -d)"
trap 'rm -rf -- "$copy"' EXIT
# Not bare: ngit will not name the source's servers from a bare repository.
git init -q "$copy"
echo "$(git -C "$HERE" rev-parse --path-format=absolute --git-common-dir)/objects" >"$copy/.git/objects/info/alternates"

# Plain git from a grasp server: ngit caps each server at 60 s, which a large
# fetch does not fit in.
if [[ "$src" == nostr://* ]]; then
  fetched=0
  while read -r url; do
    echo "Fetching $branch from $url"
    GIT_TERMINAL_PROMPT=0 git -C "$copy" fetch -q "$url" "+refs/heads/$branch:refs/source" </dev/null && { fetched=1; break; }
  done < <(cd "$copy" && ngit --json --repo "$src" repo 2>/dev/null | python3 -c '
import json, sys
r = json.load(sys.stdin)
who, name = r.get("selected_maintainer"), r.get("identifier")
if who and name:
    for server in r.get("grasp_servers") or []:
        print(f"https://{server}/{who}/{name}.git")
')
  [[ "$fetched" == 1 ]] || die "could not fetch $branch from any of $src's servers"
else
  git -C "$copy" fetch -q "$src" "+refs/heads/$branch:refs/source" || die "no branch $branch at $src"
fi

if git -C "$copy" ls-remote -q --exit-code "$dest" "refs/heads/$target" >/dev/null; then
  base="$target"
elif [[ -n "$onto" ]]; then
  base="$onto"
else
  die "$dest has no branch $target; name the branch it starts from with --onto"
fi
git -C "$copy" fetch -q "$dest" "+refs/heads/$base:refs/github" || die "no branch $base at $dest"

tip="$(cd "$copy" && python3 "$HERE/lib/restore-identities.py" refs/github -- refs/source)" || die "the restoring failed, so nothing was sent"
github="$(git -C "$copy" rev-parse refs/github)"
git -C "$copy" merge-base --is-ancestor "$github" "$tip" \
  || die "the copy does not extend $base on $dest (${github:0:8}), so nothing was sent. Either someone committed on GitHub directly, or $branch does not start from the single commit GitHub has."

echo "refs/heads/$target: $(git -C "$copy" rev-parse --short=8 refs/source) -> ${tip:0:8}, $(git -C "$copy" rev-list --count "$github..$tip") commits new to $dest"
if [[ "$push" == 0 ]]; then
  echo "Nothing sent. Run again with --push to send to $dest."
  exit 0
fi
git -C "$copy" push "$dest" "$tip:refs/heads/$target" \
  || die "$dest refused the copy and nothing changed there. A non-fast-forward means it gained commits since this copy was built: run it again."
