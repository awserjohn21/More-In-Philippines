#!/usr/bin/env bash
#
# Offline tests for verify-gitworkshop.sh. Each checked repository is a bare
# repository in a temporary folder, filled by plain pushes.
#
# Usage:
#   bash webrtc/scripts/gitworkshop/tests/verify-gitworkshop.test.sh [name-filter]

set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

setup_test() {
  mkdir -p "$T/private/postman/collections" "$T/here"
  cp "$FIX/real.sql" "$T/private/dump.sql"
  put "$T/private" postman/collections/auth.json "{\"npub\": \"$REAL_NPUB\"}"
  export GITWORKSHOP_REAL_DUMP="$T/private/dump.sql" GITWORKSHOP_REAL_POSTMAN="$T/private/postman"
  git init -q "$T/here"
  git init -q "$T/work"
  put "$T/work" README.md "MIL - Online"; commit_all "$T/work" root
  git init -q --bare "$T/gw.git"
}

send() { git -C "$T/work" push -q "$T/gw.git" "${@:-main}"; }
verify() { (cd "$T/here" && "$TOOLS/verify-gitworkshop.sh" "$@") >"$T/out" 2>&1; }

t_a_clean_repository_passes() {
  send
  verify "$T/gw.git" || fail "$(cat "$T/out")"
}

t_it_reports_the_refs_commits_and_authors() {
  put "$T/work" a.txt "a"; commit_all "$T/work"
  send main main:topic
  verify "$T/gw.git" || { fail "$(cat "$T/out")"; return; }
  grep -q "branches: main topic" "$T/out" || { fail "$(cat "$T/out")"; return; }
  grep -q "2 commit(s), 1 with no parent" "$T/out" || { fail "$(cat "$T/out")"; return; }
  grep -q "tester <tester@example.invalid>" "$T/out" || fail "$(cat "$T/out")"
}

t_a_repository_with_only_a_tag_is_checked() {
  git -C "$T/work" tag v1
  send v1
  verify "$T/gw.git" || { fail "$(cat "$T/out")"; return; }
  grep -q "tags: v1" "$T/out" || fail "$(cat "$T/out")"
}

t_a_real_value_in_an_older_commit_fails() {
  put "$T/work" docs/note.md "ask $REAL_NPUB"; commit_all "$T/work"
  git -C "$T/work" rm -q docs/note.md; commit_all "$T/work"
  send
  if verify "$T/gw.git"; then fail "passed a real npub in the history"; return; fi
  grep -q "docs/note.md" "$T/out" || fail "$(cat "$T/out")"
}

t_a_real_value_on_another_branch_fails() {
  send
  git -C "$T/work" checkout -qb topic
  put "$T/work" docs/note.md "ask $REAL_NPUB"; commit_all "$T/work"
  send topic
  if verify "$T/gw.git"; then fail "passed a real npub on a branch"; return; fi
  grep -q "docs/note.md" "$T/out" || fail "$(cat "$T/out")"
}

t_an_empty_repository_fails() {
  if verify "$T/gw.git"; then fail "passed an empty repository"; return; fi
  grep -q "empty" "$T/out" || fail "$(cat "$T/out")"
}

t_no_real_files_fails() {
  send
  unset GITWORKSHOP_REAL_DUMP GITWORKSHOP_REAL_POSTMAN
  if verify "$T/gw.git"; then fail "passed with nothing to check against"; return; fi
  grep -q "no real dump.sql" "$T/out" || fail "$(cat "$T/out")"
}

t_refuses_a_github_address() {
  if verify https://github.com/main-dev-gh/MIL-Online.git; then fail "checked GitHub"; return; fi
  grep -q "refusing" "$T/out" || fail "$(cat "$T/out")"
}

t_the_repository_is_left_as_it_was() {
  send
  local before
  before="$(git -C "$T/gw.git" for-each-ref)"
  verify "$T/gw.git" || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(git -C "$T/gw.git" for-each-ref)" "$before"
}

run_tests "$@"
