#!/usr/bin/env bash
#
# Checks what a gitworkshop repository really holds, after a push: clones it
# into a throwaway folder and runs check-no-real-data.py over every file and
# commit or tag message on every branch and tag, then reports its branches,
# tags, commits and authors. Read only: nothing is pushed or changed.
#
# Usage:
#   webrtc/scripts/gitworkshop/verify-gitworkshop.sh <nostr-url|folder>
#
# Exit 0: nothing real found. Exit 1: real data found, an empty repository,
# or the check could not run. The real files compared against are
# GITWORKSHOP_REAL_DUMP and GITWORKSHOP_REAL_POSTMAN, else this clone's own
# (lib/real-sources.sh).

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
die() { echo "verify-gitworkshop: $*" >&2; exit 1; }
source "$HERE/lib/real-sources.sh"

[[ $# == 1 ]] || die "usage: verify-gitworkshop.sh <nostr-url|folder>"
src="$1"
case "$src" in
  nostr://*) ;;
  /*|./*|../*) [[ -d "$src" ]] || die "no repository at $src"; src="$(cd "$src" && pwd)" ;;
  *) die "refusing $src: only a nostr:// URL or a local folder" ;;
esac

top="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
resolve_real_sources "$top" || die "$REAL_SOURCES_ERROR"

scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"' EXIT
GIT_TERMINAL_PROMPT=0 git clone -q --no-checkout "$src" "$scratch/clone" </dev/null 2>"$scratch/clone.err" \
  || die "could not clone $src: $(cat "$scratch/clone.err")"
cd "$scratch/clone"
[[ -n "$(git for-each-ref refs/remotes/origin refs/tags)" ]] || die "$src is empty: nothing to verify"

branches="$(git for-each-ref --format='%(refname:lstrip=3)' refs/remotes/origin | { grep -vx HEAD || true; } | tr '\n' ' ')"
tags="$(git for-each-ref --format='%(refname:lstrip=2)' refs/tags | tr '\n' ' ')"
branches="${branches% }" tags="${tags% }"
echo "$src"
echo "  branches: ${branches:-none}"
echo "  tags: ${tags:-none}"
echo "  $(git rev-list --count --all) commit(s), $(git rev-list --count --all --max-parents=0) with no parent"
echo "  authors and committers:"
git log --all --format=$'%an <%ae>\n%cn <%ce>' | sort -u | sed 's/^/    /'

python3 -I -B "$HERE/lib/export-objects.py" --out "$scratch/objects" -- --all \
  || die "could not read what $src holds"
run_guard "$HERE" "$scratch/objects" || die "$src holds real data (above)"
