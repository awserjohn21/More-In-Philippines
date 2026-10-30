#!/usr/bin/env bash
#
# Offline tests for scripts/pr.sh, shared word for word by MoreInLaw Offline and
# Online. A local bare repository stands in for origin, because a real
# nostr:// push would publish for good. The check command and the guard to
# compare against are stubbed through PR_CHECK and PR_GUARD_SRC, and a pushed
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
pr() { (cd "$T/work" && PR_CHECK="${PR_CHECK:-true}" PR_GUARD_SRC="$T/guard" "$PR" "$@") >"$T/out" 2>&1; }

commit() { w commit -q --allow-empty -m "c$RANDOM"; }

refused() { # <exit code> <args...>
  local want="$1"; shift
  pr "$@"; local got=$?
  [[ "$got" == "$want" ]] || fail "exit $got, wanted $want: $(cat "$T/out")"
}

install_guard() { cp "$T/guard" "$T/work/.git/hooks/pre-push"; }

# A started pair with one commit on the own branch, guard installed.
begin() { install_guard; pr start topic-a || { cat "$T/out"; return 1; }; commit; }

on_remote() { git -C "$T/remote.git" show-ref --verify -q "refs/heads/$1"; }
remote_tip() { git -C "$T/remote.git" rev-parse "refs/heads/$1"; }
reject() { echo "refs/heads/$1" >"$T/reject"; }

t_start_bad_feature_is_usage() { refused 2 start Fix_Login; }

t_start_without_feature_is_usage() { refused 2 start; }

t_start_feature_over_twenty_characters_is_usage() { refused 2 start abcdefghij-abcdefghij; }

t_start_feature_of_twenty_characters_is_accepted() {
  pr start abcdefghij-abcdefghi || fail "$(cat "$T/out")"
  [[ "$(w branch --show-current)" == dev4-abcdefghij-abcdefghi ]] || fail "on $(w branch --show-current)"
}

t_start_without_owner_is_refused() {
  w config --unset pr.owner
  refused 1 start topic-a
  grep -q "pr.owner" "$T/out" || fail "no hint: $(cat "$T/out")"
}

t_start_refuses_dirty_tree() {
  echo x >"$T/work/f"; w add f
  refused 1 start topic-a
  [[ "$(w branch --show-current)" == main-dev ]] || fail "moved off main-dev"
}

t_start_creates_own_branch_and_pr_twin_from_base() {
  pr start topic-a || fail "$(cat "$T/out")"
  [[ "$(w branch --show-current)" == dev4-topic-a ]] || fail "on $(w branch --show-current)"
  [[ "$(w rev-parse dev4-topic-a)" == "$(w rev-parse origin/main-dev)" ]] || fail "own branch not at origin/main-dev"
  [[ "$(w rev-parse pr/dev4-topic-a)" == "$(w rev-parse origin/main-dev)" ]] || fail "twin not at origin/main-dev"
}

t_start_stops_when_own_branch_work_is_open() {
  begin
  refused 3 start topic-b
  w show-ref --verify -q refs/heads/dev4-topic-b && fail "dev4-topic-b was created"
  [[ "$(w branch --show-current)" == dev4-topic-a ]] || fail "left dev4-topic-a"
}

t_start_new_overrides_open_work() {
  begin
  pr start topic-b --new || fail "$(cat "$T/out")"
  [[ "$(w branch --show-current)" == dev4-topic-b ]] || fail "on $(w branch --show-current)"
  w show-ref --verify -q refs/heads/pr/dev4-topic-b || fail "no pr twin"
}

t_start_allows_a_fresh_pair_with_no_work() {
  install_guard; pr start topic-a
  pr start topic-b || fail "$(cat "$T/out")"
}

t_start_allows_when_the_work_is_merged() {
  begin
  w push -q origin HEAD:refs/heads/main-dev
  pr start topic-b || fail "$(cat "$T/out")"
}

t_start_refuses_existing_own_branch() {
  w branch dev4-topic-a
  refused 1 start topic-a
}

t_start_refuses_existing_pr_twin() {
  w branch pr/dev4-topic-a
  refused 1 start topic-a
}

t_start_refuses_name_already_on_origin() {
  git -C "$T/remote.git" update-ref refs/heads/dev4-topic-a "$(w rev-parse HEAD)"
  refused 1 start topic-a
}

t_start_reads_the_base_from_origin_head() {
  git -C "$T/remote.git" branch main main-dev
  git -C "$T/remote.git" symbolic-ref HEAD refs/heads/main
  commit; w push -q origin HEAD:refs/heads/main-dev
  w fetch -q origin; w remote set-head origin main >/dev/null
  pr start topic-a || fail "$(cat "$T/out")"
  [[ "$(w rev-parse dev4-topic-a)" == "$(w rev-parse origin/main)" ]] || fail "not from origin/main"
  [[ "$(w rev-parse dev4-topic-a)" != "$(w rev-parse origin/main-dev)" ]] || fail "branched from main-dev"
}

t_start_refuses_when_origin_head_is_unset() {
  w remote set-head origin -d >/dev/null
  refused 1 start topic-a
  grep -q "set-head" "$T/out" || fail "no hint: $(cat "$T/out")"
}

t_push_refuses_on_a_pr_branch() {
  begin; w switch -q pr/dev4-topic-a
  refused 1 push
}

t_push_refuses_on_the_base() {
  install_guard; commit
  refused 1 push
  on_remote main-dev && [[ "$(remote_tip main-dev)" == "$(w rev-parse HEAD)" ]] && fail "main-dev was pushed"
  return 0
}

t_push_refuses_without_a_pr_twin() {
  install_guard; w switch -q -c lone; commit
  refused 1 push
  grep -q "pr.sh start" "$T/out" || fail "no hint: $(cat "$T/out")"
}

t_push_refuses_dirty_tree() {
  begin; echo x >"$T/work/f"; w add f
  refused 1 push
  on_remote dev4-topic-a && fail "pushed"
  return 0
}

t_push_refuses_missing_guard() {
  pr start topic-a; commit
  refused 1 push
  grep -q "pre-push" "$T/out" || fail "no install hint: $(cat "$T/out")"
}

t_push_refuses_outdated_guard() {
  begin; echo '# old' >"$T/work/.git/hooks/pre-push"
  refused 1 push
}

t_push_refuses_empty_work() {
  install_guard; pr start topic-a
  refused 1 push
}

t_push_refuses_failing_check() {
  begin
  PR_CHECK=false refused 1 push
  on_remote dev4-topic-a && fail "own branch pushed after a failing check"
  on_remote pr/dev4-topic-a && fail "pr branch pushed after a failing check"
  return 0
}

t_push_sends_own_branch_then_pr_branch() {
  begin
  pr push || fail "$(cat "$T/out")"
  [[ "$(remote_tip dev4-topic-a)" == "$(w rev-parse HEAD)" ]] || fail "own branch not on origin"
  [[ "$(remote_tip pr/dev4-topic-a)" == "$(w rev-parse HEAD)" ]] || fail "pr branch not on origin"
  [[ "$(w branch --show-current)" == dev4-topic-a ]] || fail "left the own branch"
}

t_push_sends_nothing_else() {
  begin; w branch other
  pr push || fail "$(cat "$T/out")"
  on_remote other && fail "other branch was pushed"
  return 0
}

t_push_second_commit_updates_both() {
  begin; pr push || fail "$(cat "$T/out")"
  commit; pr push || fail "$(cat "$T/out")"
  [[ "$(remote_tip pr/dev4-topic-a)" == "$(w rev-parse HEAD)" ]] || fail "pr branch behind"
}

t_push_refused_own_branch_sends_no_pr_branch() {
  begin; reject dev4-topic-a
  refused 1 push
  on_remote pr/dev4-topic-a && fail "pr branch was sent"
  return 0
}

t_push_failed_pr_push_is_finished_by_a_rerun() {
  begin; reject pr/dev4-topic-a
  refused 1 push
  on_remote dev4-topic-a || fail "own branch not pushed"
  grep -q "rerun" "$T/out" || fail "no rerun hint: $(cat "$T/out")"
  rm "$T/reject"
  pr push || fail "$(cat "$T/out")"
  [[ "$(remote_tip pr/dev4-topic-a)" == "$(w rev-parse HEAD)" ]] || fail "rerun did not finish"
}

t_push_after_amend_needs_force() {
  begin; pr push || fail "$(cat "$T/out")"
  w commit -q --amend --allow-empty -m "amended"
  refused 1 push
  grep -q "force" "$T/out" || fail "no force hint: $(cat "$T/out")"
}

t_push_force_moves_both_branches() {
  begin; pr push || fail "$(cat "$T/out")"
  w commit -q --amend --allow-empty -m "amended"
  pr push --force || fail "$(cat "$T/out")"
  [[ "$(remote_tip dev4-topic-a)" == "$(w rev-parse HEAD)" ]] || fail "own branch did not move"
  [[ "$(remote_tip pr/dev4-topic-a)" == "$(w rev-parse HEAD)" ]] || fail "pr branch did not move"
}

t_push_force_refuses_when_remote_moved() {
  begin; pr push || fail "$(cat "$T/out")"
  git -C "$T/remote.git" update-ref refs/heads/dev4-topic-a "$(w rev-parse origin/main-dev)"
  w commit -q --amend --allow-empty -m "amended"
  refused 1 push --force
  [[ "$(remote_tip pr/dev4-topic-a)" != "$(w rev-parse HEAD)" ]] || fail "pr branch moved anyway"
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
  git -C "$T/work" config pr.owner dev4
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
