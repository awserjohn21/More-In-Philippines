#!/usr/bin/env bash
# Pushes your work to gitworkshop as a pull request, refusing every step that
# would write to the team repository by accident. A branch named pr/<name>
# opens a pull request and any other name is a direct push, which stays public
# for good, so the checks live here instead of in habit. The same file is used
# by MoreInLaw Offline and Online; keep the copies identical.
#
# You commit on your own branch. push sends it, then moves its pull
# request twin up to it and pushes that. The twin is pr/<branch>-<YYYYMMDD>, made by
# the first push and reused while its pull request is open. Only that first push
# goes through git: it saves the new pull request's id as branch.<twin>.nostr-pr,
# and every later push sends a revision of it with ngit send --in-reply-to.
# Once the pull request is merged the next push makes a new dated twin and drops the merged one locally
# (a branch cannot be deleted on origin through nostr://, so that one stays).
# The branch you are on is your name, so nothing is configured.
#
# Usage:
#   scripts/pr.sh push [--force] [--title TEXT --body FILE | --interactive]
#       check, push your branch, move its twin up to it (making a dated one when
#       there is none or the last is merged) and push that. Stops before the
#       twin if origin refuses your branch. --force is for after an amend or
#       rebase and uses --force-with-lease on both branches.
#       A push that opens a pull request must bring its title and description,
#       written to .github/instructions/github-pr-writing-conventions.instructions.md:
#       --title with --body (a Markdown file), or --interactive (-i), which asks
#       for them and needs a terminal. A push to a pull request that is already
#       open takes neither; ngit pr set-subject / set-cover-note change them.
#   scripts/pr.sh sync
#       merge origin's base branch into your branch, for after a maintainer
#       merged your pull request. Never pushes and never rewrites history.
#
# Exit codes: 0 done, 1 refused, 2 usage.
# The commit author check lives in hooks/pre-push; this only makes sure the
# hook is installed. PR_CHECK, PR_GUARD_SRC, PR_TODAY, PR_NGIT and PR_ASSUME_TTY exist for the tests.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHECK="${PR_CHECK:-$HERE/check.sh}"
GUARD_SRC="${PR_GUARD_SRC:-$HERE/hooks/pre-push}"
NGIT="${PR_NGIT:-ngit}"

usage() { echo "Usage: scripts/pr.sh push [--force] [--title TEXT --body FILE | --interactive] | sync" >&2; exit 2; }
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

# The headings the convention fixes. Checked in the script because the text is
# the one thing here that cannot be fixed after the fact by a rerun.
HEADINGS=("## 📋 Summary" "## 🔗 Associated Issue" "## 🖥️ Steps to Test Locally" "## ✅ Steps to Test")

check_text() {
  [[ -n "$1" && "$1" != *$'\n'* ]] || refuse "the title must be one line that is not empty"
  local h
  for h in "${HEADINGS[@]}"; do
    grep -qxF -- "$h" <<<"$2" || refuse "the description lacks the heading '$h'"
  done
}

# Prompts go to stderr so they show even when stdout is captured.
ask() { local a=""; printf '%s ' "$1" >&2; IFS= read -r a || true; printf '%s' "$a"; }

ask_lines() {
  local l; echo "$1 (empty line to finish)" >&2
  while IFS= read -r l && [[ -n "$l" ]]; do printf '%s\n' "$l"; done
}

bullets() { sed 's/^/- /' <<<"$1"; }

# Sets title and desc from the questions, for a person with no text prepared.
ask_text() {
  local twin="$1" summary issue build prereq steps
  title="$(ask "Title (start with a verb such as Add or Fix):")"
  [[ -n "$title" ]] || refuse "a title is required, nothing pushed"
  summary="$(ask_lines "Summary, one change per line:")"
  [[ -n "$summary" ]] || refuse "a summary is required, nothing pushed"
  issue="$(ask "Issue link (gitworkshop):")"
  [[ -n "$issue" ]] || refuse "an issue link is required, nothing pushed"
  build="$(ask_lines "Build steps, one command per line:")"
  prereq="$(ask_lines "Prerequisites, optional:")"
  steps="$(ask_lines "Steps to test, each 'Run X and confirm Y':")"
  [[ -n "$steps" ]] || refuse "at least one step to test is required, nothing pushed"
  desc="$(
    printf '## 📋 Summary\n\n%s\n\n' "$(bullets "$summary")"
    printf '## 🔗 Associated Issue\n\n- Issue: %s\n\n' "$issue"
    printf '## 🖥️ Steps to Test Locally\n\n**Branch:** `%s`\n\n' "$twin"
    [[ -z "$build" ]] || printf '**Build Steps:**\n\n```sh\n%s\n```\n\n' "$build"
    [[ -z "$prereq" ]] || printf '**Prerequisites:**\n\n%s\n\n' "$(bullets "$prereq")"
    printf '## ✅ Steps to Test\n\n%s\n' "$(bullets "$steps")"
  )"
  check_text "$title" "$desc"
  printf '\n%s\n\n%s\n\n' "$title" "$desc" >&2
  [[ "$(ask "Push this pull request? [y/N]")" =~ ^[yY]$ ]] || refuse "declined, nothing pushed"
}

push() {
  local force=0 interactive=0 title="" body="" has_title=0 has_body=0 desc=""
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --force) force=1 ;;
      --interactive|-i) interactive=1 ;;
      --title) [[ $# -ge 2 ]] || usage; title="$2"; has_title=1; shift ;;
      --body) [[ $# -ge 2 ]] || usage; body="$2"; has_body=1; shift ;;
      *) usage ;;
    esac
    shift
  done
  [[ "$has_title" == "$has_body" ]] || usage
  [[ "$interactive" == 0 || "$has_title" == 0 ]] || usage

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

  # Opening is judged on origin's copy, not on `fresh`: a twin whose first push
  # failed is still unopened, and a rerun without text would open it untitled.
  local opening=0 pr_opts=()
  git show-ref --verify -q "refs/remotes/origin/$twin" || opening=1
  if [[ "$opening" == 1 ]]; then
    if [[ "$interactive" == 1 ]]; then
      [[ -t 0 || -n "${PR_ASSUME_TTY:-}" ]] || refuse "--interactive needs a terminal: use --title and --body"
      ask_text "$twin"
    elif [[ "$has_title" == 1 ]]; then
      [[ -f "$body" ]] || refuse "no such body file: $body"
      desc="$(<"$body")"
      check_text "$title" "$desc"
    else
      refuse "opening $twin needs a title and description: pass --title and --body FILE, or --interactive"
    fi
    # git writes every non-ASCII byte of a push option as an octal escape and ngit does
    # not decode it, so the emojis in the headings arrived as digits; the description is
    # set through ngit instead. ngit refuses a title alone, so the title stands in for it.
    pr_opts=(-o "title=$title" -o "description=$title")
  elif [[ "$has_title" == 1 || "$interactive" == 1 ]]; then
    refuse "$twin is already open: change its text with ngit pr set-subject and ngit pr set-cover-note"
  fi
  local pr_id=""
  if [[ "$opening" == 0 ]]; then
    pr_id="$(git config "branch.$twin.nostr-pr" || true)"
    [[ -n "$pr_id" ]] || refuse "$twin is open but its pull request id is not saved, nothing pushed: run git config branch.$twin.nostr-pr <id from ngit pr list>, then rerun"
  fi
  "$CHECK" || refuse "checks failed, nothing pushed"

  local own_lease=() pr_lease=()
  [[ "$force" == 1 ]] && own_lease=("--force-with-lease=$b")
  [[ "$force" == 1 && "$fresh" == 0 ]] && pr_lease=("--force-with-lease=$twin")

  git push -u "${own_lease[@]}" origin "refs/heads/$b:refs/heads/$b" \
    || refuse "origin did not accept $b; nothing was sent to $twin"
  git branch -f "$twin" "$b"
  if [[ "$opening" == 0 ]]; then
    send_revision "$base" "$b" "$twin" "$pr_id"
    echo "pull request branch: $twin"
    return
  fi
  local pushed
  pushed="$(git push -u "${pr_lease[@]}" "${pr_opts[@]}" origin "refs/heads/$twin:refs/heads/$twin" 2>&1)" \
    || { printf '%s\n' "$pushed" >&2; refuse "$b is pushed but $twin is not: rerun scripts/pr.sh push to send it"; }
  printf '%s\n' "$pushed"
  [[ -z "$merged" ]] || git branch -D "$merged" >/dev/null
  local id; id="$(grep -oE -m1 'refs/nostr/[0-9a-f]{64}' <<<"$pushed" | head -1 || true)"; id="${id#refs/nostr/}"
  [[ -z "$id" ]] || git config "branch.$twin.nostr-pr" "$id"
  [[ -n "$id" ]] && "$NGIT" pr set-cover-note "$id" --body "$desc" >/dev/null \
    || refuse "$twin is open but its description is not set; run ngit pr set-cover-note ${id:-<id from ngit pr list>} --body FILE"
  echo "pull request branch: $twin"
}

# Every open pull request's id, one per line.
open_ids() {
  local out; out="$("$NGIT" pr list --json --status open,draft)" || return 1
  grep -oE '"id": *"nevent1[0-9a-z]+"' <<<"$out" | grep -oE 'nevent1[0-9a-z]+' | sort -u || true
}

# A push to an open twin let ngit guess from the branch whether it was a new pull
# request, and on 2026-11-05 and 11-06 it guessed wrong and opened duplicates. Naming
# the open one with --in-reply-to leaves nothing to guess. Nothing is closed here: a
# PR that appears anyway may be a teammate's, so its close command is only printed.
send_revision() {
  local base="$1" b="$2" twin="$3" pr_id="$4" before after dup="" i
  before="$(open_ids)" || refuse "$b is pushed but ngit pr list failed, so no revision was sent: rerun scripts/pr.sh push"
  # ngit's own --force is needed because it refuses a revision of more than a handful of
  # commits ("too many commits (19)") and a long-lived branch always exceeds that. It only
  # lifts that limit: --in-reply-to still pins the pull request, so no history is rewritten.
  "$NGIT" send "origin/$base..$twin" --in-reply-to "$pr_id" --force-pr --defaults --force \
    || refuse "$b is pushed but the revision of $twin was not sent: rerun scripts/pr.sh push"
  after="$(open_ids)" || refuse "the revision was sent but ngit pr list failed: check with ngit pr list that it opened no second pull request"
  # The first 61 characters of an nevent are the event id; the relay hints after
  # them can differ between two listings of the same pull request.
  while IFS= read -r i; do
    [[ -z "$i" ]] || grep -q "^${i:0:61}" <<<"$before" || dup+="$i"$'\n'
  done <<<"$after"
  [[ -z "$dup" ]] && return
  {
    echo "pr.sh: a new pull request appeared while the revision of $twin was sent."
    echo "If it is yours, it duplicates $pr_id; close it with:"
    while IFS= read -r i; do
      [[ -z "$i" ]] || echo "  ngit pr close $i --reason \"duplicate of $pr_id\""
    done <<<"$dup"
  } >&2
  exit 1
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
