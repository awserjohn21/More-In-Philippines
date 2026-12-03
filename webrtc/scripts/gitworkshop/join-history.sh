#!/usr/bin/env bash
#
# Joins the old history to the team repository for good (TODO C23, run on the
# freeze day, 2026-11-16): the branch `history` becomes the real parent of the
# single commit, every branch is rewritten onto it, private names are replaced
# in every commit's files, paths and messages, and every author and committer
# becomes "<npub> <npub>". After the push a plain clone runs `git log` and
# `git blame` into 2024 with no attach-history.sh.
#
# Built in a work repository beside this clone (no ref here moves), from the
# branches the remote serves right now, which must equal this clone's tracking
# refs: a branch pushed after the last fetch would be lost by the forced push.
# Without --push it only builds and checks.
#
# Usage (from this clone, after `git fetch <remote>`):
#   webrtc/scripts/gitworkshop/join-history.sh [--push] [--work <dir>] [--remote <name>]
#
# Needs: git filter-repo's Python module (FILTER_REPO_PYTHON, by default
# ~/.local/share/filter-repo-venv/bin/python), the names file and allow list
# (PRIVATE_NAMES_FILE, PRIVATE_NAMES_ALLOW, as for private_names.py) and the
# authors map (GITWORKSHOP_HISTORY_AUTHORS, as for import-history.sh).
# Optional: JOIN_HISTORY_REDACT, exact values to take out of every old file version
# and message, built from the real-data guard's findings with
#   lib/join-history.py real-values <real dump.sql> <real postman/> -- --remotes=<remote> --not <remote>/history
# and kept outside the repository, since it holds the values.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LIB="$HERE/lib/join-history.py"
die() { echo "join-history: $*" >&2; exit 1; }

push=0 work="" remote=origin
while [[ $# -gt 0 ]]; do
  case "$1" in
    --push) push=1; shift ;;
    --work) [[ $# -ge 2 ]] || die "--work needs a folder"; work="$2"; shift 2 ;;
    --remote) [[ $# -ge 2 ]] || die "--remote needs a name"; remote="$2"; shift 2 ;;
    *) die "unknown argument $1" ;;
  esac
done

PY="${FILTER_REPO_PYTHON:-$HOME/.local/share/filter-repo-venv/bin/python}"
[[ -x "$PY" ]] || PY=python3
"$PY" -I -c 'import git_filter_repo' 2>/dev/null \
  || die "git filter-repo's Python module is missing; set FILTER_REPO_PYTHON to a python that has it"

names="${PRIVATE_NAMES_FILE:-$HOME/.config/moreinlaw/private-names.txt}"
[[ -f "$names" ]] || die "no names file at $names, so nothing would be replaced"
authors="${GITWORKSHOP_HISTORY_AUTHORS:-$HERE/../../gitworkshop-history-authors.txt}"
[[ -f "$authors" ]] || die "no authors file at $authors"
export GITWORKSHOP_HISTORY_AUTHORS="$authors"

url="$(git remote get-url "$remote")" || die "no remote $remote"
case "$url" in
  nostr://*) ;;
  /*) [[ -d "$url" ]] || die "no repository at $url" ;;
  *) die "refusing $url: only a nostr:// URL or a local folder, never GitHub or another forge" ;;
esac
clone="$(git rev-parse --path-format=absolute --git-common-dir)"

echo "Reading the branches $remote serves..."
snapshot="$(git ls-remote --heads "$remote")" || die "could not list $remote's branches"
[[ -n "$snapshot" ]] || die "$remote serves no branches"
declare -A tip=()
while read -r id ref; do
  b="${ref#refs/heads/}"
  # Over nostr:// a pr/ branch is an open pull request; rewriting it would open another.
  [[ "$b" != pr/* ]] || die "an open pull request ($b): merge or close it before the freeze"
  local_id="$(git rev-parse -q --verify "refs/remotes/$remote/$b" || true)"
  [[ "$local_id" == "$id" ]] \
    || die "$b is ${id:0:8} on $remote but ${local_id:0:8} here: fetch, and stop if anyone pushed during the freeze"
  tip[$b]="$id"
done <<<"$snapshot"
[[ -n "${tip[history]:-}" ]] || die "$remote has no branch history to join"
[[ -n "${tip[main]:-}" ]] || die "$remote has no branch main"

root="$(git --no-replace-objects rev-list --max-parents=0 "${tip[main]}")"
[[ "$(wc -l <<<"$root")" == 1 ]] || die "main has more than one root, so it is not the single-commit history"
[[ "$root" != "$(git --no-replace-objects rev-list --max-parents=0 "${tip[history]}")" ]] \
  || die "main already starts at history's first commit: the join has been done"

missing="$(GIT_NO_REPLACE_OBJECTS=1 "$PY" -I -B "$LIB" identities "$authors" "${tip[@]}" "^${tip[history]}")" \
  || die "these emails have no npub in $authors, so they would be published:
$missing"

work="${work:-$HOME/.local/state/join-history/$(date +%Y%m%d-%H%M%S)}"
[[ ! -e "$work" ]] || die "$work exists; pick a new --work folder"
mkdir -p "$work"
# Not bare: git-remote-nostr refuses to push from a bare repository.
git init -q "$work"
echo "$clone/objects" >"$work/.git/objects/info/alternates"
for b in "${!tip[@]}"; do git -C "$work" update-ref "refs/heads/$b" "${tip[$b]}"; done
git -C "$work" symbolic-ref HEAD refs/heads/main
printf '%s\n' "$snapshot" >"$work/.git/join-history-snapshot"

# What each tip must hold afterwards: its own files with private_names.py apply run over them. A
# tip that already had the privacy commit comes out byte for byte the same.
echo "Working out what each branch must hold afterwards..."
declare -A want=()
for b in "${!tip[@]}"; do
  if [[ "$b" == history ]]; then want[$b]="$(git -C "$work" rev-parse "${tip[$b]}^{tree}")"; continue; fi
  wt="$work.expect"
  git -C "$work" worktree add -q --detach "$wt" "${tip[$b]}"
  "$PY" -I -B "$HERE/private_names.py" apply "$wt" >/dev/null
  git -C "$wt" add -A
  want[$b]="$(git -C "$wt" write-tree)"
  git -C "$work" worktree remove --force "$wt"
done

echo "Rewriting ${#tip[@]} branches..."
git -C "$work" replace --graft "$root" "${tip[history]}"
(cd "$work" && "$PY" -I -B "$LIB" rewrite "$authors") || die "the rewrite failed, so nothing was sent"

failed=0
check() { echo "  $1"; failed=1; }
echo "Checking..."
[[ -z "$(git -C "$work" replace -l)" ]] || check "replace refs are left behind"
[[ "$(git -C "$work" rev-parse history)" == "${tip[history]}" ]] || check "history's commits changed ids"
history_root="$(git -C "$work" rev-list --max-parents=0 history)"
for b in "${!tip[@]}"; do
  [[ "$(git -C "$work" rev-parse "$b^{tree}")" == "${want[$b]}" ]] \
    || check "$b's files differ from private_names.py apply on its old tip"
  [[ "$(git -C "$work" rev-list --max-parents=0 "$b")" == "$history_root" ]] \
    || check "$b does not start at history's first commit"
  ! git -C "$work" merge-base --is-ancestor "$root" "$b" 2>/dev/null \
    || check "$b still reaches the old single commit ${root:0:8}"
done
(cd "$work" && "$PY" -I -B "$LIB" verify) | sed 's/^/  /' || check "a private name or a non-npub identity is left"
[[ "$failed" == 0 ]] || die "the joined history failed its checks, so nothing was sent (work copy: $work)"

echo "Joined. Commit map (old id, new id): $work/.git/filter-repo/commit-map"
for b in $(printf '%s\n' "${!tip[@]}" | sort); do
  printf '  %-28s %s -> %s  (%s commits)\n' "$b" "${tip[$b]:0:8}" \
    "$(git -C "$work" rev-parse --short=8 "$b")" "$(git -C "$work" rev-list --count "$b")"
done

if [[ "$push" == 0 ]]; then
  echo "Not sent: rerun with --push to force-push these branches to $remote ($url)."
  exit 0
fi

refspecs=()
for b in "${!tip[@]}"; do
  [[ "$(git -C "$work" rev-parse "$b")" == "${tip[$b]}" ]] || refspecs+=("+refs/heads/$b:refs/heads/$b")
done
echo "Force-pushing ${#refspecs[@]} branches to $url..."
git -C "$work" push --no-verify "$url" "${refspecs[@]}"
echo "Sent. Check every grasp server with git ls-remote before lifting the freeze."
