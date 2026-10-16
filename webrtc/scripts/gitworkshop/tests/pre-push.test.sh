#!/usr/bin/env bash
#
# Offline tests for hooks/pre-push, installed in a temporary clone and run by
# real git pushes. A bare repository whose path holds "npub1" stands in for
# gitworkshop, the way a grasp server's address names the owner's npub.
#
# Usage:
#   bash webrtc/scripts/gitworkshop/tests/pre-push.test.sh [name-filter]

set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

setup_test() {
  git init -q "$T/src"
  put "$T/src" README.md "MIL - Online"; commit_all "$T/src" root
  cp "$TOOLS/hooks/pre-push" "$T/src/.git/hooks/pre-push"
  mkdir -p "$T/private/postman/collections"
  cp "$FIX/real.sql" "$T/private/dump.sql"
  put "$T/private" postman/collections/auth.json "{\"npub\": \"$REAL_NPUB\"}"
  export GITWORKSHOP_TOOLS="$TOOLS"
  export GITWORKSHOP_REAL_DUMP="$T/private/dump.sql" GITWORKSHOP_REAL_POSTMAN="$T/private/postman"
  GW="$T/npub1test/autodrafter.git"
  git init -q --bare "$GW"
  git init -q --bare "$T/plain.git"
}

gpush() { git -C "$T/src" push "$@" >"$T/out" 2>&1; }
gw_has() { git -C "$GW" rev-parse -q --verify "$1" >/dev/null; }

t_a_clean_push_to_gitworkshop_passes() {
  gpush "$GW" main || { fail "$(cat "$T/out")"; return; }
  gw_has main || fail "main was not pushed"
}

t_a_real_value_in_a_file_is_refused() {
  put "$T/src" docs/note.md "ask $REAL_NPUB"; commit_all "$T/src"
  if gpush "$GW" main; then fail "pushed a real npub"; return; fi
  grep -q "docs/note.md" "$T/out" || { fail "$(cat "$T/out")"; return; }
  ! gw_has main || fail "main was pushed"
}

t_a_real_value_in_a_commit_message_is_refused() {
  git -C "$T/src" commit -q --allow-empty -m "for $REAL_NPUB"
  if gpush "$GW" main; then fail "pushed a real npub in a message"; return; fi
  grep -q "npub" "$T/out" || fail "$(cat "$T/out")"
}

t_a_real_value_in_an_older_commit_is_refused() {
  put "$T/src" docs/note.md "ask $REAL_NPUB"; commit_all "$T/src"
  git -C "$T/src" rm -q docs/note.md; commit_all "$T/src"
  if gpush "$GW" main; then fail "pushed a real npub kept in the history"; return; fi
  grep -q "docs/note.md" "$T/out" || fail "$(cat "$T/out")"
}

t_a_real_value_in_an_annotated_tag_is_refused() {
  git -C "$T/src" tag -a v1 -m "see $REAL_NPUB"
  if gpush "$GW" v1; then fail "pushed a real npub in a tag"; return; fi
  grep -q "npub" "$T/out" || fail "$(cat "$T/out")"
}

t_a_backup_file_is_refused() {
  put "$T/src" db_backups/old.dump "x"; commit_all "$T/src"
  if gpush "$GW" main; then fail "pushed a backup"; return; fi
  grep -q "old.dump" "$T/out" || fail "$(cat "$T/out")"
}

t_commits_gitworkshop_already_has_are_not_checked_again() {
  git -C "$T/src" remote add gw "$GW"
  put "$T/src" docs/note.md "ask $REAL_NPUB"; commit_all "$T/src"
  gpush --no-verify gw main || { fail "$(cat "$T/out")"; return; }
  put "$T/src" README.md "changed"; commit_all "$T/src"
  gpush gw main || fail "$(cat "$T/out")"
}

# Clean content, so only the history check can refuse it.
t_a_push_carrying_github_history_is_refused() {
  git -C "$T/src" remote add github https://github.com/main-dev-gh/MIL-Online.git
  git -C "$T/src" update-ref refs/remotes/github/main HEAD
  if gpush "$GW" main; then fail "pushed GitHub's history"; return; fi
  grep -q "to-gitworkshop.sh" "$T/out" || { fail "$(cat "$T/out")"; return; }
  ! gw_has main || fail "main was pushed"
}

t_other_remotes_are_not_checked() {
  put "$T/src" docs/note.md "ask $REAL_NPUB"; commit_all "$T/src"
  gpush "$T/plain.git" main || fail "$(cat "$T/out")"
}

t_a_deletion_is_not_checked() {
  gpush "$GW" main:topic || { fail "$(cat "$T/out")"; return; }
  unset GITWORKSHOP_REAL_DUMP
  gpush "$GW" :topic || fail "$(cat "$T/out")"
}

t_no_real_files_refuses_the_push() {
  unset GITWORKSHOP_REAL_DUMP GITWORKSHOP_REAL_POSTMAN
  if gpush "$GW" main; then fail "pushed with nothing to check against"; return; fi
  grep -q "no real dump.sql" "$T/out" || fail "$(cat "$T/out")"
}

t_the_clones_own_real_files_are_used_by_default() {
  unset GITWORKSHOP_REAL_DUMP GITWORKSHOP_REAL_POSTMAN
  mkdir -p "$T/src/webrtc/db"
  cp "$FIX/real.sql" "$T/src/webrtc/db/dump.sql"
  cp -r "$T/private/postman" "$T/src/webrtc/postman"
  put "$T/src" docs/note.md "ask $REAL_NPUB"
  git -C "$T/src" add docs/note.md; git -C "$T/src" commit -q -m note
  if gpush "$GW" main; then fail "pushed a real npub"; return; fi
  grep -q "docs/note.md" "$T/out" || fail "$(cat "$T/out")"
}

t_real_files_that_are_the_made_up_copy_refuse_the_push() {
  mkdir -p "$T/src/webrtc/ci/ngit/db"
  cp "$FIX/made-up.sql" "$T/src/webrtc/ci/ngit/db/dump.sql"
  cp "$FIX/made-up.sql" "$T/private/dump.sql"
  if gpush "$GW" main; then fail "checked against the made-up copy"; return; fi
  grep -q "is the made-up copy" "$T/out" || fail "$(cat "$T/out")"
}

t_a_missing_guard_refuses_the_push() {
  export GITWORKSHOP_TOOLS="$T/nowhere"
  if gpush "$GW" main; then fail "pushed without the guard"; return; fi
  grep -q "cannot find" "$T/out" || fail "$(cat "$T/out")"
}

t_the_previous_hook_still_runs_with_the_same_input() {
  printf '#!/bin/sh\ncat >"%s/seen"\nexit 1\n' "$T" >"$T/src/.git/hooks/pre-push.previous"
  chmod +x "$T/src/.git/hooks/pre-push.previous"
  if gpush "$T/plain.git" main; then fail "ignored the previous hook's refusal"; return; fi
  grep -q "refs/heads/main" "$T/seen" || fail "previous hook got: $(cat "$T/seen")"
}

run_tests "$@"
