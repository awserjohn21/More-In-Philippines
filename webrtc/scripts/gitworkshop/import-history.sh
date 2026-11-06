#!/usr/bin/env bash
#
# Publishes the old GitHub history for gitworkshop (GD.2 reversed, 2026-11-06).
# The old tip is rewritten so every author and committer is an npub
# (lib/npubify-history.py) and sent as the branch `history`. A reader runs
# attach-history.sh, which grafts that branch under the single commit with
# `git replace`, so `git log` and `git blame` run through the first commit into
# the old history. A branch, not a replace ref: ngit and the grasp servers
# refuse refs/replace/* (tried 2026-11-06). The single commit and everything
# after it keep their ids. The work is done in a throwaway repository beside
# this clone, so no ref here moves; any destination but a nostr:// URL or a
# local folder is refused.
#
# Usage (from this clone):
#   webrtc/scripts/gitworkshop/import-history.sh [--push] [--root <commit>] [--branch <name>] <old-repo> <old-tip> <nostr-url|folder>
#
#   <old-repo>  the archive's clone (a folder) or URL
#   <old-tip>   the old commit the single commit was made from (its files must
#               equal the single commit's, or blame would credit the wrong
#               commits)
#   --root      the single commit; by default this clone's only root commit
#   --branch    the branch to send, `history` by default
#   --push      send it; without it, only build and report
#
# Who is which npub: webrtc/gitworkshop-history-authors.txt, or
# $GITWORKSHOP_HISTORY_AUTHORS (gitignored; see the .example next to it).

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
die() { echo "import-history: $*" >&2; exit 1; }

push=0 root="" branch=history
while [[ $# -gt 0 ]]; do
  case "$1" in
    --push) push=1; shift ;;
    --root) [[ $# -ge 2 ]] || die "--root needs a commit"; root="$2"; shift 2 ;;
    --branch) [[ $# -ge 2 ]] || die "--branch needs a name"; branch="$2"; shift 2 ;;
    -*) die "unknown option $1" ;;
    *) break ;;
  esac
done
[[ $# == 3 ]] || die "usage: import-history.sh [--push] [--root <commit>] [--branch <name>] <old-repo> <old-tip> <nostr-url|folder>"
old="$1" old_tip="$2" dest="$3"

case "$dest" in
  nostr://*) ;;
  /*|./*|../*) [[ -d "$dest" ]] || die "no repository at $dest"; dest="$(cd "$dest" && pwd)" ;;
  *) die "refusing $dest: only a nostr:// URL or a local folder, never GitHub or another forge" ;;
esac
if [[ -d "$old" ]]; then
  old="$(cd "$old" && pwd)"
  old_tip="$(git -C "$old" rev-parse --verify -q "$old_tip^{commit}")" || die "no commit $old_tip in $old"
fi

if [[ -z "$root" ]]; then
  roots="$(git rev-list --max-parents=0 HEAD)"
  [[ "$(wc -l <<<"$roots")" == 1 ]] || die "this clone has more than one root commit; name the single commit with --root"
  root="$roots"
fi
root="$(git rev-parse --verify -q "$root^{commit}")" || die "cannot read the single commit $root"
[[ -z "$(git rev-parse -q --verify "$root^")" ]] || die "$root has a parent, so it is not the single commit"

AUTHORS="${GITWORKSHOP_HISTORY_AUTHORS:-$HERE/../../gitworkshop-history-authors.txt}"
[[ -f "$AUTHORS" ]] || die "no authors file at $AUTHORS; copy webrtc/gitworkshop-history-authors.example.txt and fill it in"

copy="$(mktemp -d)"
trap 'rm -rf -- "$copy"' EXIT
# Not bare: git-remote-nostr refuses to push from a bare repository.
git init -q "$copy"
echo "$(git rev-parse --path-format=absolute --git-common-dir)/objects" >"$copy/.git/objects/info/alternates"
git -C "$copy" fetch -q "$old" "$old_tip:refs/old" || die "could not fetch $old_tip from $old"

old_commit="$(git -C "$copy" rev-parse refs/old)"
[[ "$(git -C "$copy" rev-parse "$old_commit^{tree}")" == "$(git -C "$copy" rev-parse "$root^{tree}")" ]] \
  || die "the files differ between ${old_commit:0:8} and the single commit ${root:0:8}, so blame would credit the wrong commits; name the commit the single commit was made from"

new_tip="$(cd "$copy" && python3 -I -B "$HERE/lib/npubify-history.py" "$AUTHORS" "$old_commit")" \
  || die "the rewrite failed, so nothing was sent"

# The guard's rule, applied here too: this repository has no pre-push hook.
bad="$(git -C "$copy" log --format=$'%an\t%ae\n%cn\t%ce' "$new_tip" \
  | awk -F'\t' '!($1 == $2 && length($2) == 63 && $2 ~ /^npub1[02-9ac-hj-np-z]+$/)' | sort -u)"
[[ -z "$bad" ]] || die "an identity is not an npub, so nothing was sent:"$'\n'"$bad"

# Only to count what a reader will see: the graft stays in this throwaway.
git -C "$copy" replace --graft "$root" "$new_tip"
echo "${new_tip:0:8} is the old tip, rewritten; grafted under ${root:0:8} it makes $(git -C "$copy" rev-list --count "$root") commits, $(git -C "$copy" log --format='%an' "$root" | sort -u | wc -l) authors, all npubs"
git -C "$copy" replace -d "$root" >/dev/null

if [[ "$push" == 0 ]]; then
  echo "Nothing sent. Run again with --push to publish the branch $branch to $dest."
  exit 0
fi
git -C "$copy" push -q "$dest" "$new_tip:refs/heads/$branch" \
  || die "$dest refused the branch $branch and nothing changed there"
echo "Sent $new_tip to $dest as $branch. Readers run webrtc/scripts/gitworkshop/attach-history.sh in their clone."
