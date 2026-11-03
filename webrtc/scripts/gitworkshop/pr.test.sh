#!/usr/bin/env bash
#
# Offline tests for scripts/pr.sh, shared word for word by MoreInLaw Offline and
# Online. A local bare repository stands in for origin, because a real
# nostr:// push would publish for good. The check command and the guard to
# compare against are stubbed through PR_CHECK and PR_GUARD_SRC, today's date
# through PR_TODAY, and a pushed
# ref is refused by an `update` hook that reads $T/reject.
#
# Usage:
#   bash <dir>/pr.test.sh [name-filter]

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PR="$HERE/../pr.sh"
[[ -f "$PR" ]] || PR="$HERE/pr.sh"
ROOT_TMP="${TMPDIR:-/tmp}"
PASS=0
FAIL=0

fail() { echo "    $*"; return 1; }

w() { git -C "$T/work" "$@"; }

# pr.sh run inside the work clone; stdout and stderr both land in $T/out.
pr() { (cd "$T/work" && PR_CHECK="${PR_CHECK:-true}" PR_GUARD_SRC="$T/guard" PR_TODAY="${PR_TODAY:-20261103}" "$PR" "$@") >"$T/out" 2>&1; }

commit() { w commit -q --allow-empty -m "c$RANDOM"; }

refused() { # <exit code> <args...>
  local want="$1"; shift
  pr "$@"; local got=$?
  [[ "$got" == "$want" ]] || fail "exit $got, wanted $want: $(cat "$T/out")"
}

install_guard() { cp "$T/guard" "$T/work/.git/hooks/pre-push"; }

# The developer's own branch (dev4) with one commit, guard installed.
own() { install_guard; w switch -q -c dev4; commit; }

# Advance origin's base branch by one commit, then return to where you were.
advance_base() {
  local was; was="$(w branch --show-current)"
  w switch -q main-dev; commit; w push -q origin main-dev; w switch -q "$was"
}

on_remote() { git -C "$T/remote.git" show-ref --verify -q "refs/heads/$1"; }
remote_tip() { git -C "$T/remote.git" rev-parse "refs/heads/$1"; }
reject() { echo "refs/heads/$1" >"$T/reject"; }

t_push_refuses_on_a_pr_branch() {
  install_guard; w switch -q -c pr/x; commit
  refused 1 push
}

t_push_refuses_on_the_base() {
  install_guard; commit
  refused 1 push
  on_remote main-dev && [[ "$(remote_tip main-dev)" == "$(w rev-parse HEAD)" ]] && fail "main-dev was pushed"
  return 0
}

t_push_refuses_on_a_protected_name() {
  install_guard; w switch -q -c main-prod; commit
  refused 1 push
  on_remote main-prod && fail "main-prod was pushed"
  return 0
}

t_push_refuses_a_detached_head() {
  own; w switch -q --detach
  refused 1 push
}

t_push_refuses_dirty_tree() {
  own; echo x >"$T/work/f"; w add f
  refused 1 push
  on_remote dev4 && fail "pushed"
  return 0
}

t_push_refuses_missing_guard() {
  w switch -q -c dev4; commit
  refused 1 push
  grep -q "pre-push" "$T/out" || fail "no install hint: $(cat "$T/out")"
}

t_push_refuses_outdated_guard() {
  own; echo '# old' >"$T/work/.git/hooks/pre-push"
  refused 1 push
}

t_the_install_text_never_moves_a_marked_guard_aside() {
  own; echo '# old' >"$T/work/.git/hooks/pre-push"
  refused 1 push
  grep -q "grep -q '^# moreinlaw-push-guard'" "$T/out" || fail "install text: $(cat "$T/out")"
}

t_push_refuses_empty_work() {
  install_guard; w switch -q -c dev4
  refused 1 push
}

t_push_refuses_failing_check() {
  own
  PR_CHECK=false refused 1 push
  on_remote dev4 && fail "own branch pushed after a failing check"
  on_remote pr/dev4-20261103 && fail "pr branch pushed after a failing check"
  return 0
}

t_push_refuses_when_origin_head_is_unset() {
  own; w remote set-head origin -d >/dev/null
  refused 1 push
  grep -q "set-head" "$T/out" || fail "no hint: $(cat "$T/out")"
}

t_push_first_push_creates_a_dated_twin() {
  own
  w show-ref --verify -q refs/heads/pr/dev4-20261103 && fail "twin existed before the push"
  pr push || fail "$(cat "$T/out")"
  [[ "$(w rev-parse pr/dev4-20261103)" == "$(w rev-parse HEAD)" ]] || fail "local twin not at HEAD"
}

t_push_sends_own_branch_then_pr_branch() {
  own
  pr push || fail "$(cat "$T/out")"
  [[ "$(remote_tip dev4)" == "$(w rev-parse HEAD)" ]] || fail "own branch not on origin"
  [[ "$(remote_tip pr/dev4-20261103)" == "$(w rev-parse HEAD)" ]] || fail "pr branch not on origin"
  [[ "$(w branch --show-current)" == dev4 ]] || fail "left the own branch"
}

t_push_second_commit_updates_both() {
  own; pr push || fail "$(cat "$T/out")"
  commit; pr push || fail "$(cat "$T/out")"
  [[ "$(remote_tip dev4)" == "$(w rev-parse HEAD)" ]] || fail "own branch behind"
  [[ "$(remote_tip pr/dev4-20261103)" == "$(w rev-parse HEAD)" ]] || fail "pr branch behind"
}

t_push_sends_nothing_else() {
  own; w branch other
  pr push || fail "$(cat "$T/out")"
  on_remote other && fail "other branch was pushed"
  return 0
}

t_push_refused_own_branch_sends_no_pr_branch() {
  own; reject dev4
  refused 1 push
  on_remote pr/dev4-20261103 && fail "pr branch was sent"
  return 0
}

t_push_failed_pr_push_is_finished_by_a_rerun() {
  own; reject pr/dev4-20261103
  refused 1 push
  on_remote dev4 || fail "own branch not pushed"
  grep -q "rerun" "$T/out" || fail "no rerun hint: $(cat "$T/out")"
  rm "$T/reject"
  pr push || fail "$(cat "$T/out")"
  [[ "$(remote_tip pr/dev4-20261103)" == "$(w rev-parse HEAD)" ]] || fail "rerun did not finish"
}

t_push_after_amend_needs_force() {
  own; pr push || fail "$(cat "$T/out")"
  w commit -q --amend --allow-empty -m "amended"
  refused 1 push
  grep -q "force" "$T/out" || fail "no force hint: $(cat "$T/out")"
}

t_push_force_moves_both_branches() {
  own; pr push || fail "$(cat "$T/out")"
  w commit -q --amend --allow-empty -m "amended"
  pr push --force || fail "$(cat "$T/out")"
  [[ "$(remote_tip dev4)" == "$(w rev-parse HEAD)" ]] || fail "own branch did not move"
  [[ "$(remote_tip pr/dev4-20261103)" == "$(w rev-parse HEAD)" ]] || fail "pr branch did not move"
}

t_push_force_refuses_when_remote_moved() {
  own; pr push || fail "$(cat "$T/out")"
  git -C "$T/remote.git" update-ref refs/heads/dev4 "$(w rev-parse main-dev)"
  w commit -q --amend --allow-empty -m "amended"
  refused 1 push --force
  [[ "$(remote_tip pr/dev4-20261103)" != "$(w rev-parse HEAD)" ]] || fail "pr branch moved anyway"
}

# A maintainer's merge lands the commits on origin's base branch; the next push
# starts a fresh dated twin, because ngit would attach a push to the merged
# pull request of the same branch name instead of opening a new one.
merge_on_origin() { w push -q origin HEAD:refs/heads/main-dev; }

local_branch() { w show-ref --verify -q "refs/heads/$1"; }

t_push_keeps_an_open_pr_branch() {
  own; pr push || fail "$(cat "$T/out")"
  commit; PR_TODAY=20261104 pr push || fail "$(cat "$T/out")"
  [[ "$(remote_tip pr/dev4-20261103)" == "$(w rev-parse HEAD)" ]] || fail "open twin not updated"
  on_remote pr/dev4-20261104 && fail "a second twin was made for an open pull request"
  return 0
}

t_push_after_a_merge_opens_a_new_dated_branch() {
  own; pr push || fail "$(cat "$T/out")"
  merge_on_origin
  commit; PR_TODAY=20261104 pr push || fail "$(cat "$T/out")"
  [[ "$(remote_tip pr/dev4-20261104)" == "$(w rev-parse HEAD)" ]] || fail "new twin not on origin"
}

t_push_after_a_merge_drops_the_old_twin_locally() {
  own; pr push || fail "$(cat "$T/out")"
  merge_on_origin
  commit; PR_TODAY=20261104 pr push || fail "$(cat "$T/out")"
  local_branch pr/dev4-20261103 && fail "old twin still local"
  on_remote pr/dev4-20261103 || fail "old twin was deleted on origin"
}

t_push_same_day_after_a_merge_adds_a_suffix() {
  own; pr push || fail "$(cat "$T/out")"
  merge_on_origin
  commit; pr push || fail "$(cat "$T/out")"
  [[ "$(remote_tip pr/dev4-20261103-2)" == "$(w rev-parse HEAD)" ]] || fail "suffixed twin not on origin"
}

t_push_continues_an_open_undated_twin() {
  own; w branch pr/dev4; w push -q origin pr/dev4
  commit; pr push || fail "$(cat "$T/out")"
  [[ "$(remote_tip pr/dev4)" == "$(w rev-parse HEAD)" ]] || fail "undated twin not updated"
  on_remote pr/dev4-20261103 && fail "a dated twin was made for an open pull request"
  return 0
}

t_push_retires_a_merged_undated_twin() {
  own; w branch pr/dev4; w push -q origin pr/dev4
  merge_on_origin
  commit; pr push || fail "$(cat "$T/out")"
  local_branch pr/dev4 && fail "merged undated twin still local"
  [[ "$(remote_tip pr/dev4-20261103)" == "$(w rev-parse HEAD)" ]] || fail "dated twin not on origin"
}

t_push_reuses_an_unpushed_twin() {
  own; w branch pr/dev4
  pr push || fail "$(cat "$T/out")"
  [[ "$(remote_tip pr/dev4)" == "$(w rev-parse HEAD)" ]] || fail "unpushed twin not sent"
  on_remote pr/dev4-20261103 && fail "a dated twin was made"
  return 0
}

t_push_counts_a_twin_deleted_on_origin_as_merged() {
  own; pr push || fail "$(cat "$T/out")"
  merge_on_origin
  git -C "$T/remote.git" update-ref -d refs/heads/pr/dev4-20261103
  commit; PR_TODAY=20261104 pr push || fail "$(cat "$T/out")"
  [[ "$(remote_tip pr/dev4-20261104)" == "$(w rev-parse HEAD)" ]] || fail "new twin not on origin"
}

t_push_failed_new_twin_keeps_the_old_one() {
  own; pr push || fail "$(cat "$T/out")"
  merge_on_origin
  commit; reject pr/dev4-20261104
  PR_TODAY=20261104 refused 1 push
  local_branch pr/dev4-20261103 || fail "old twin deleted although the new one was refused"
}

t_push_force_after_a_merge_sends_the_new_twin() {
  own; pr push || fail "$(cat "$T/out")"
  merge_on_origin
  commit; w commit -q --amend --allow-empty -m "amended"
  PR_TODAY=20261104 pr push --force || fail "$(cat "$T/out")"
  [[ "$(remote_tip pr/dev4-20261104)" == "$(w rev-parse HEAD)" ]] || fail "new twin not on origin"
}

t_sync_refuses_dirty_tree() {
  own; echo x >"$T/work/f"; w add f
  refused 1 sync
}

t_sync_refuses_on_a_pr_branch() {
  install_guard; w switch -q -c pr/x
  refused 1 sync
}

t_sync_refuses_on_the_base() {
  refused 1 sync
}

t_sync_merges_the_base_into_the_own_branch() {
  own; advance_base
  pr sync || fail "$(cat "$T/out")"
  w merge-base --is-ancestor origin/main-dev dev4 || fail "base not merged in"
  [[ "$(w branch --show-current)" == dev4 ]] || fail "left the own branch"
}

t_sync_up_to_date_is_ok() {
  own
  pr sync || fail "$(cat "$T/out")"
  grep -qi "up to date" "$T/out" || fail "no message: $(cat "$T/out")"
}

t_sync_never_pushes() {
  own; advance_base
  pr sync || fail "$(cat "$T/out")"
  on_remote dev4 && fail "sync pushed"
  return 0
}

t_sync_conflict_stops_with_a_hint() {
  echo base >"$T/work/f"; w add f; w commit -q -m base-file; w push -q origin main-dev
  own; echo own >"$T/work/f"; w commit -q -am own-edit
  w switch -q main-dev; echo other >"$T/work/f"; w commit -q -am other-edit; w push -q origin main-dev; w switch -q dev4
  refused 1 sync
  w rev-parse -q --verify MERGE_HEAD >/dev/null || fail "no merge left in progress"
  grep -q "resolve" "$T/out" || fail "no hint: $(cat "$T/out")"
}

for t in $(declare -F | awk '{print $3}' | grep '^t_'); do
  [[ -z "${1:-}" || "$t" == *"$1"* ]] || continue
  T="$(mktemp -d "$ROOT_TMP/pr-test.XXXXXXXX")"
  export GIT_CONFIG_GLOBAL="$T/gitconfig" GIT_CONFIG_NOSYSTEM=1
  git config --global user.name tester; git config --global user.email tester@example.com
  git config --global init.defaultBranch main-dev
  printf '#!/bin/sh\nexit 0\n' >"$T/guard"; chmod +x "$T/guard"
  git init -q --bare "$T/remote.git"
  printf '#!/bin/sh\ngrep -qx "$1" "%s" 2>/dev/null && { echo "rejected by test" >&2; exit 1; }\nexit 0\n' "$T/reject" >"$T/remote.git/hooks/update"
  chmod +x "$T/remote.git/hooks/update"
  git init -q "$T/work"
  git -C "$T/work" remote add origin "$T/remote.git"
  git -C "$T/work" commit -q --allow-empty -m seed
  git -C "$T/work" push -q origin main-dev
  git -C "$T/work" fetch -q origin
  git -C "$T/work" branch -q -u origin/main-dev
  git -C "$T/work" remote set-head origin main-dev >/dev/null
  if "$t" >"$T/why" 2>&1; then
    PASS=$((PASS + 1)); echo "PASS $t"
  else
    FAIL=$((FAIL + 1)); echo "FAIL $t"
    cat "$T/why"
  fi
  rm -rf -- "$T"
done

echo "$PASS passed, $FAIL failed"
[[ "$FAIL" == 0 ]]
