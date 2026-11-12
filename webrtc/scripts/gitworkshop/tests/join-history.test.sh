#!/usr/bin/env bash
#
# Offline tests for join-history.sh: a small team repository shaped like
# MoreInLaw - Online's on 2026-11-12 (a cleaned `history` branch, a single
# commit with no parent, later commits that still hold a private name, a
# privacy commit that replaced it, a nickname and a Gmail identity) is joined
# into one history. The remote is a local bare folder; nothing reaches a network.
#
# Usage:
#   bash webrtc/scripts/gitworkshop/tests/join-history.test.sh [name-filter]

set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

JOIN="$TOOLS/join-history.sh"
ALICE="npub1qpzry9x8gf2tvdw0s3jn54khce6mua7lqpzry9x8gf2tvdw0s3jn54khce"
BOB="npub1$(printf 'p%.0s' $(seq 58))"

as() {
  local who="$1" mail="$2"
  shift 2
  GIT_AUTHOR_NAME="$who" GIT_AUTHOR_EMAIL="$mail" GIT_COMMITTER_NAME="$who" GIT_COMMITTER_EMAIL="$mail" "$@"
}
as_npub() { as "$1" "$1" "${@:2}"; }

setup_test() {
  # The names file and allow list, in private_names.py's format.
  printf 'regex:Zorblat==>teammate-a\n' >"$T/names.txt"
  printf '^deploy/app\\.env$::ZORBLAT_HOME\n' >"$T/allow.txt"
  export PRIVATE_NAMES_FILE="$T/names.txt" PRIVATE_NAMES_ALLOW="$T/allow.txt"
  printf '# made up\nnick.person@gmail.example %s\n' "$BOB" >"$T/authors.txt"
  export GITWORKSHOP_HISTORY_AUTHORS="$T/authors.txt"
  unset JOIN_HISTORY_REDACT

  W="$T/build"
  git init -q "$W"
  put "$W" f.txt "first line by alice"
  put "$W" deploy/app.env "ZORBLAT_HOME=/srv"
  put "$W" docs/teammate-a-guide.md "guide"
  git -C "$W" add -A; as_npub "$ALICE" git -C "$W" commit -q -m "Initial commit"
  printf 'second line by bob\n' >>"$W/f.txt"
  # Author and committer two different npubs, as on GitHub's merges in the old history.
  git -C "$W" add -A
  GIT_AUTHOR_NAME="$BOB" GIT_AUTHOR_EMAIL="$BOB" GIT_COMMITTER_NAME="$ALICE" GIT_COMMITTER_EMAIL="$ALICE" \
    git -C "$W" commit -q -m "bob adds a line"
  git -C "$W" branch -q -m history
  HISTORY_TIP="$(git -C "$W" rev-parse history)"

  # The single commit: history's files plus one the history left out, the way 7e74f38b
  # holds the made-up dump that the cleaned history does not.
  git -C "$W" switch -q --orphan main
  git -C "$W" read-tree history && git -C "$W" checkout-index -af
  put "$W" made-up.sql "-- made up"
  # The cleaned history renamed this file; the single commit still has the name in its path.
  git -C "$W" mv docs/teammate-a-guide.md docs/Zorblat-guide.md
  git -C "$W" add -A; as_npub "$ALICE" git -C "$W" commit -q -m "chore: start from one commit"
  OLD_ROOT="$(git -C "$W" rev-parse main)"

  put "$W" docs/notes.md "Ask Zorblat about the server"
  put "$W" docs/Zorblat-hand-over.md "hand-over"
  git -C "$W" add -A; as "Nick" "$ALICE@nostr" git -C "$W" commit -q -m "docs: notes from Zorblat"
  printf 'gmail line\n' >>"$W/f.txt"
  git -C "$W" add -A; as "Nick Person" "nick.person@gmail.example" git -C "$W" commit -q -m "a gmail commit"
  # A real value that came and went again, the way old dump rows did on 2026-11-05.
  put "$W" data.sql "INSERT INTO users VALUES ('$REAL_NPUB');"
  git -C "$W" add -A; as_npub "$ALICE" git -C "$W" commit -q -m "data: rows for $REAL_NPUB"
  git -C "$W" rm -q data.sql; as_npub "$ALICE" git -C "$W" commit -q -m "data: drop the rows"
  git -C "$W" branch -q old-dev

  PRIVATE_NAMES_FILE="$T/names.txt" PRIVATE_NAMES_ALLOW="$T/allow.txt" \
    python3 -I -B "$TOOLS/private_names.py" apply "$W" >/dev/null
  git -C "$W" add -A; as_npub "$ALICE" git -C "$W" commit -q -m "chore(privacy): replace private names"
  git -C "$W" branch -q new-dev
  git -C "$W" switch -q old-dev
  printf 'old-dev work, Zorblat said so\n' >>"$W/docs/notes.md"
  git -C "$W" rm -q docs/Zorblat-hand-over.md
  git -C "$W" add -A; as_npub "$BOB" git -C "$W" commit -q -m "old-dev: more notes"
  git -C "$W" switch -q main

  TEAM="$T/team.git"
  git init -q --bare "$TEAM"
  git -C "$W" push -q "$TEAM" history main old-dev new-dev
  git -C "$TEAM" symbolic-ref HEAD refs/heads/main

  CLONE="$T/clone"
  git clone -q "$TEAM" "$CLONE"
  OLD_MAIN_TREE="$(git -C "$CLONE" rev-parse 'origin/main^{tree}')"
  OLD_NEW_DEV_TREE="$(git -C "$CLONE" rev-parse 'origin/new-dev^{tree}')"
}

run_join() { (cd "$CLONE" && "$JOIN" --work "$T/work" "$@") >"$T/out" 2>&1; }
in_work() { git -C "$T/work" "$@"; }

t_graft_becomes_a_real_parent() {
  run_join || { cat "$T/out"; fail "join failed"; return; }
  local roots single
  roots="$(in_work rev-list --max-parents=0 main)"
  assert_eq "$(in_work log -1 --format=%s "$roots")" "Initial commit" || return
  single="$(in_work log --format='%H %s' main | awk '/chore: start from one commit/ {print $1}')"
  assert_eq "$(in_work rev-parse "$single^")" "$HISTORY_TIP" || return
  assert_eq "$(in_work replace -l)" ""
}

t_history_keeps_its_ids() {
  run_join || { cat "$T/out"; fail "join failed"; return; }
  assert_eq "$(in_work rev-parse history)" "$HISTORY_TIP"
}

t_tips_after_the_privacy_commit_keep_their_files() {
  run_join || { cat "$T/out"; fail "join failed"; return; }
  assert_eq "$(in_work rev-parse 'main^{tree}')" "$OLD_MAIN_TREE" || return
  assert_eq "$(in_work rev-parse 'new-dev^{tree}')" "$OLD_NEW_DEV_TREE"
}

t_tips_before_the_privacy_commit_lose_the_name_but_keep_allowed_lines() {
  run_join || { cat "$T/out"; fail "join failed"; return; }
  in_work grep -q Zorblat old-dev -- docs && fail "a private name is left in old-dev's docs"
  in_work cat-file -e old-dev~1:docs/teammate-a-hand-over.md || fail "the path holding the name was not renamed"
  assert_eq "$(in_work show old-dev:deploy/app.env)" "ZORBLAT_HOME=/srv" || return
  in_work show old-dev:docs/notes.md | grep -q 'teammate-a said so' || fail "old-dev's own line was not rewritten"
}

t_a_file_the_history_already_renamed_survives_the_join() {
  run_join || { cat "$T/out"; fail "join failed"; return; }
  local b
  for b in main old-dev new-dev; do
    assert_eq "$(in_work show "$b:docs/teammate-a-guide.md")" "guide" || return
  done
}

t_deleting_a_file_under_its_old_name_deletes_it_after_the_join() {
  run_join || { cat "$T/out"; fail "join failed"; return; }
  ! in_work cat-file -e old-dev:docs/teammate-a-hand-over.md 2>/dev/null || fail "the deleted file is back"
}

t_no_old_version_of_a_file_keeps_the_name() {
  run_join || { cat "$T/out"; fail "join failed"; return; }
  local c
  for c in $(in_work rev-list --all); do
    in_work grep -q Zorblat "$c" -- docs && fail "commit ${c:0:8} still holds the name"
  done
  return 0
}

t_messages_and_identities_are_clean() {
  run_join || { cat "$T/out"; fail "join failed"; return; }
  in_work log --all --format=%B | grep -q Zorblat && fail "a message still holds the name"
  local bad
  bad="$(in_work log --all --format=$'%an\t%ae\n%cn\t%ce' | awk -F'\t' '!($1 == $2 && $2 ~ /^npub1[a-z0-9]{58}$/)' | sort -u)"
  assert_eq "$bad" "" || return
  assert_eq "$(in_work log -1 --format=%ae --grep='a gmail commit' main)" "$BOB"
}

t_no_branch_reaches_the_old_single_commit() {
  run_join || { cat "$T/out"; fail "join failed"; return; }
  local b
  for b in main old-dev new-dev history; do
    in_work merge-base --is-ancestor "$OLD_ROOT" "$b" 2>/dev/null && fail "$b still reaches the old single commit"
  done
  return 0
}

t_refuses_an_identity_with_no_npub() {
  as "Stranger" "stranger@example.invalid" git -C "$W" commit -q --allow-empty -m "unknown author"
  git -C "$W" push -q "$TEAM" main
  git -C "$CLONE" fetch -q
  run_join && fail "joined although an identity has no npub"
  grep -q 'stranger@example.invalid' "$T/out" || fail "the unknown email was not named"
}

t_refuses_when_the_remote_moved_since_the_last_fetch() {
  as_npub "$ALICE" git -C "$W" commit -q --allow-empty -m "pushed during the freeze"
  git -C "$W" push -q "$TEAM" main
  run_join && fail "joined from a stale snapshot"
  grep -q 'main' "$T/out" || fail "the moved branch was not named"
}

t_refuses_an_open_pull_request_branch() {
  git -C "$W" push -q "$TEAM" new-dev:refs/heads/pr/some-change
  git -C "$CLONE" fetch -q
  run_join && fail "joined with an open pull request"
  grep -q 'pr/some-change' "$T/out" || fail "the pull request branch was not named"
}

t_refuses_without_the_names_file() {
  export PRIVATE_NAMES_FILE="$T/missing.txt"
  run_join && fail "joined without the names file"
  return 0
}

t_redacted_values_leave_every_old_file_and_message() {
  printf '%s==>***REMOVED***\n' "$REAL_NPUB" >"$T/redact.txt"
  export JOIN_HISTORY_REDACT="$T/redact.txt"
  run_join || { cat "$T/out"; fail "join failed"; return; }
  local c
  for c in $(in_work rev-list --all); do
    in_work grep -q "$REAL_NPUB" "$c" && { fail "commit ${c:0:8} still holds the value"; return; }
  done
  in_work log --all --format=%B | grep -q "$REAL_NPUB" && { fail "a message still holds the value"; return; }
  assert_eq "$(in_work rev-parse 'main^{tree}')" "$OLD_MAIN_TREE"
}

t_refuses_a_redacted_value_that_a_tip_still_holds() {
  printf 'ZORBLAT_HOME==>***REMOVED***\n' >"$T/redact.txt"
  export JOIN_HISTORY_REDACT="$T/redact.txt"
  run_join && fail "joined although a tip still holds a redacted value"
  grep -q "differ" "$T/out" || fail "$(cat "$T/out")"
}

t_real_values_lists_what_the_guard_finds_after_the_history() {
  mkdir -p "$T/postman/collections"
  printf '{}\n' >"$T/postman/collections/a.json"
  (cd "$CLONE" && python3 -I -B "$TOOLS/lib/join-history.py" real-values "$FIX/real.sql" "$T/postman" \
    -- --remotes=origin --not origin/history) >"$T/values" 2>"$T/err" || { cat "$T/err"; fail "real-values failed"; return; }
  grep -qxF "$REAL_NPUB==>***REMOVED***" "$T/values" || fail "the real npub is not listed: $(cat "$T/values")"
}

# A clone that ran attach-history.sh before 2026-11-12 grafts the single commit onto the old,
# leaked history, which holds files no redact list can fix.
graft_a_leaked_history() {
  local leaked
  put "$T/leak" webrtc/.env "DB_PASSWORD=x"
  git init -q "$T/leak" && git -C "$T/leak" add -A && as_npub "$ALICE" git -C "$T/leak" commit -q -m leaked
  git -C "$CLONE" fetch -q "$T/leak" HEAD
  leaked="$(git -C "$CLONE" rev-parse FETCH_HEAD)"
  git -C "$CLONE" replace --graft "$OLD_ROOT" "$leaked"
}

t_real_values_ignores_a_graft_in_the_clone() {
  graft_a_leaked_history
  mkdir -p "$T/postman/collections"
  printf '{}\n' >"$T/postman/collections/a.json"
  (cd "$CLONE" && python3 -I -B "$TOOLS/lib/join-history.py" real-values "$FIX/real.sql" "$T/postman" \
    -- --remotes=origin --not origin/history) >"$T/values" 2>"$T/err" || fail "$(cat "$T/err")"
}

t_a_graft_in_the_clone_does_not_reach_the_join() {
  graft_a_leaked_history
  run_join || { cat "$T/out"; fail "join failed"; return; }
  assert_eq "$(in_work rev-list --count main)" "8"
}

t_dry_run_pushes_nothing() {
  local before
  before="$(git -C "$TEAM" for-each-ref)"
  run_join || { cat "$T/out"; fail "join failed"; return; }
  assert_eq "$(git -C "$TEAM" for-each-ref)" "$before"
}

t_push_moves_every_branch_and_a_fresh_clone_has_one_history() {
  run_join --push || { cat "$T/out"; fail "join failed"; return; }
  local b
  for b in main old-dev new-dev history; do
    assert_eq "$(git -C "$TEAM" rev-parse "$b")" "$(in_work rev-parse "$b")" || return
  done
  git clone -q "$TEAM" "$T/fresh"
  assert_eq "$(git -C "$T/fresh" log --format=%s main | tail -1)" "Initial commit" || return
  assert_eq "$(git -C "$T/fresh" rev-list --count main)" "8" || return
  assert_eq "$(git -C "$T/fresh" blame --porcelain -L1,1 main -- f.txt | head -1 | cut -d" " -f1)" \
    "$(git -C "$T/fresh" rev-list --max-parents=0 main)" || return
  git -C "$T/fresh" fsck --strict --no-progress >/dev/null 2>&1 || fail "fsck --strict failed"
}

run_tests "${1:-}"
