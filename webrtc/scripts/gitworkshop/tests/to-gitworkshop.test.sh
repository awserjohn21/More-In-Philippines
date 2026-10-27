#!/usr/bin/env bash
#
# Offline tests for to-gitworkshop.sh. Each destination is a bare repository
# in a temporary folder.
#
# Usage:
#   bash webrtc/scripts/gitworkshop/tests/to-gitworkshop.test.sh [name-filter]

set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

setup_test() {
  make_source "$T/src"
  git init -q --bare "$T/dest.git"
}

copy() { (cd "$T/src" && "$TOOLS/to-gitworkshop.sh" "$@") >"$T/out" 2>&1; }
dest_has_main() { git -C "$T/dest.git" rev-parse -q --verify main >/dev/null; }
dest_log() { git -C "$T/dest.git" log -1 --format="$1" "${@:2}" main; }

t_refuses_a_github_destination() {
  if copy --push https://github.com/main-dev-gh/MIL-Online.git; then fail "pushed to GitHub"; return; fi
  grep -q "refusing" "$T/out" || fail "$(cat "$T/out")"
}

t_refuses_a_local_folder_that_does_not_exist() {
  if copy --push "$T/nowhere.git"; then fail "accepted a missing folder"; return; fi
  grep -q "no repository at" "$T/out" || fail "$(cat "$T/out")"
}

t_without_push_nothing_is_sent() {
  copy "$T/dest.git" || { fail "$(cat "$T/out")"; return; }
  grep -q "Nothing sent" "$T/out" || { fail "$(cat "$T/out")"; return; }
  ! dest_has_main || fail "main was created"
}

t_push_sends_one_commit_with_no_parent() {
  copy --push "$T/dest.git" || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(git -C "$T/dest.git" rev-list --count main)" 1 || return
  assert_eq "$(dest_log %P)" ""
}

t_the_commit_is_the_team_npub_dated_in_utc() {
  copy --push "$T/dest.git" || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(dest_log '%an <%ae> | %cn <%ce>')" "$TEAM_NPUB <$TEAM_NPUB> | $TEAM_NPUB <$TEAM_NPUB>" || return
  assert_eq "$(dest_log '%ad %cd' --date=raw | awk '{print $2, $4}')" "+0000 +0000"
}

t_the_printed_commit_is_the_one_sent() {
  copy --push "$T/dest.git" || { fail "$(cat "$T/out")"; return; }
  grep -q "$(git -C "$T/dest.git" rev-parse main)" "$T/out" || fail "$(cat "$T/out")"
}

t_the_made_up_copies_replace_the_real_files() {
  copy --push "$T/dest.git" || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(git -C "$T/dest.git" show main:webrtc/db/dump.sql)" "$(cat "$FIX/made-up.sql")" || return
  assert_eq "$(git -C "$T/dest.git" show main:webrtc/postman/collections/auth.json)" "{\"npub\": \"$MADE_UP_NPUB\"}"
}

# Mode bits included: ls-tree prints them, so a lost executable bit shows.
t_every_other_file_is_unchanged() {
  copy --push "$T/dest.git" || { fail "$(cat "$T/out")"; return; }
  local swapped='	webrtc/(db/dump\.sql|postman/collections/auth\.json)$'
  assert_eq "$(git -C "$T/dest.git" ls-tree -r main | grep -Ev "$swapped")" \
            "$(git -C "$T/src" ls-tree -r main | grep -Ev "$swapped")"
}

t_a_tracked_file_that_gitignore_matches_is_kept() {
  put "$T/src" .gitignore "*.log"; put "$T/src" keep.log "kept"
  git -C "$T/src" add -f keep.log; commit_all "$T/src"
  copy --push "$T/dest.git" || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(git -C "$T/dest.git" show main:keep.log)" "kept"
}

# A clean filter set up after the commit changes what git add stores, so the
# copy would no longer be what <rev> holds.
t_a_copy_that_differs_from_the_revision_is_not_sent() {
  put "$T/src" .gitattributes "*.txt filter=upper"; put "$T/src" note.txt "lower"; commit_all "$T/src"
  git config --global filter.upper.clean "tr a-z A-Z"
  if copy --push "$T/dest.git"; then fail "sent a changed copy"; return; fi
  grep -q "note.txt" "$T/out" || { fail "$(cat "$T/out")"; return; }
  ! dest_has_main || fail "main was created"
}

t_a_real_value_anywhere_stops_it() {
  put "$T/src" docs/note.md "ask $REAL_NPUB"; commit_all "$T/src"
  if copy --push "$T/dest.git"; then fail "sent a real npub"; return; fi
  grep -q "docs/note.md" "$T/out" || { fail "$(cat "$T/out")"; return; }
  ! dest_has_main || fail "main was created"
}

t_a_backup_file_stops_it() {
  put "$T/src" db_backups/old.dump "x"; commit_all "$T/src"
  if copy --push "$T/dest.git"; then fail "sent a backup"; return; fi
  grep -q "old.dump" "$T/out" || fail "$(cat "$T/out")"
}

t_a_listed_file_is_left_out_even_with_real_data_in_it() {
  put "$T/src" db_backups/old.dump "x"; put "$T/src" docs/keys.md "ask $REAL_NPUB"; commit_all "$T/src"
  printf '# kept on GitHub until migration day\n\ndb_backups/old.dump\ndocs/keys.md\n' >"$T/leave-out"
  GITWORKSHOP_LEAVE_OUT="$T/leave-out" copy --push "$T/dest.git" || { fail "$(cat "$T/out")"; return; }
  local skipped='	(webrtc/(db/dump\.sql|postman/collections/auth\.json)|db_backups/old\.dump|docs/keys\.md)$'
  assert_eq "$(git -C "$T/dest.git" ls-tree -r main | grep -Ev "$skipped")" \
            "$(git -C "$T/src" ls-tree -r main | grep -Ev "$skipped")" || return
  ! git -C "$T/dest.git" cat-file -e main:db_backups/old.dump 2>/dev/null || { fail "sent the backup"; return; }
  ! git -C "$T/dest.git" cat-file -e main:docs/keys.md 2>/dev/null || fail "sent the listed doc"
}

t_what_is_left_out_is_printed() {
  put "$T/src" db_backups/old.dump "x"; commit_all "$T/src"
  echo "db_backups/old.dump" >"$T/leave-out"
  GITWORKSHOP_LEAVE_OUT="$T/leave-out" copy "$T/dest.git" || { fail "$(cat "$T/out")"; return; }
  grep -q "left out: db_backups/old.dump" "$T/out" || fail "$(cat "$T/out")"
}

# After C17 deletes the backups on main, the list's entries name nothing.
t_a_listed_file_that_is_gone_is_fine() {
  echo "db_backups/deleted.dump" >"$T/leave-out"
  GITWORKSHOP_LEAVE_OUT="$T/leave-out" copy "$T/dest.git" || fail "$(cat "$T/out")"
}

t_a_listed_path_outside_the_copy_is_refused() {
  echo "../outside" >"$T/leave-out"
  if GITWORKSHOP_LEAVE_OUT="$T/leave-out" copy "$T/dest.git"; then fail "accepted ../outside"; return; fi
  grep -q "leave-out" "$T/out" || fail "$(cat "$T/out")"
}

# After C17 main's dump.sql is the made-up copy: the guard would then compare
# made-up with made-up and pass anything.
t_refuses_when_the_real_dump_is_the_made_up_copy() {
  cp "$FIX/made-up.sql" "$T/src/webrtc/db/dump.sql"; commit_all "$T/src"
  if copy --push "$T/dest.git"; then fail "checked against the made-up copy"; return; fi
  grep -q "is the made-up copy" "$T/out" || fail "$(cat "$T/out")"
}

t_refuses_a_collection_without_a_made_up_copy() {
  put "$T/src" webrtc/postman/collections/extra.json "{}"; commit_all "$T/src"
  if copy --push "$T/dest.git"; then fail "sent a real collection"; return; fi
  grep -q "extra.json" "$T/out" || fail "$(cat "$T/out")"
}

t_refuses_a_revision_without_made_up_copies() {
  git -C "$T/src" rm -rq webrtc/ci; commit_all "$T/src"
  if copy --push "$T/dest.git"; then fail "sent without made-up copies"; return; fi
  grep -q "webrtc/ci/ngit" "$T/out" || fail "$(cat "$T/out")"
}

t_the_real_files_can_come_from_elsewhere() {
  put "$T/src" docs/note.md "ask $OTHER_NPUB"; commit_all "$T/src"
  mkdir -p "$T/private/postman"; cp "$FIX/other.sql" "$T/private/dump.sql"
  if GITWORKSHOP_REAL_DUMP="$T/private/dump.sql" GITWORKSHOP_REAL_POSTMAN="$T/private/postman" \
     copy --push "$T/dest.git"; then fail "ignored GITWORKSHOP_REAL_DUMP"; return; fi
  grep -q "docs/note.md" "$T/out" || fail "$(cat "$T/out")"
}

t_a_second_push_needs_replace() {
  copy --push "$T/dest.git" || { fail "$(cat "$T/out")"; return; }
  put "$T/src" README.md "changed"; commit_all "$T/src"
  if copy --push "$T/dest.git"; then fail "forced without --replace"; return; fi
  copy --push --replace "$T/dest.git" || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(git -C "$T/dest.git" rev-list --count main)" 1 || return
  assert_eq "$(git -C "$T/dest.git" show main:README.md)" "changed"
}

t_replace_needs_push() {
  if copy --replace "$T/dest.git"; then fail "accepted --replace alone"; return; fi
  grep -q -- "--replace only" "$T/out" || fail "$(cat "$T/out")"
}

t_main_is_copied_unless_a_revision_is_named() {
  git -C "$T/src" checkout -qb other
  put "$T/src" other.txt "other"; commit_all "$T/src"
  copy --push "$T/dest.git" || { fail "$(cat "$T/out")"; return; }
  if git -C "$T/dest.git" cat-file -e main:other.txt 2>/dev/null; then fail "copied the checked-out branch"; return; fi
  copy --push --replace "$T/dest.git" other || { fail "$(cat "$T/out")"; return; }
  git -C "$T/dest.git" cat-file -e main:other.txt || fail "did not copy the named revision"
}

t_this_clone_is_left_as_it_was() {
  local before after
  before="$(git -C "$T/src" for-each-ref; git -C "$T/src" status --porcelain)"
  copy --push "$T/dest.git" || { fail "$(cat "$T/out")"; return; }
  after="$(git -C "$T/src" for-each-ref; git -C "$T/src" status --porcelain)"
  assert_eq "$after" "$before"
}

# origin stands in for GitHub; a commit pushed there that this clone never
# pulled makes local main stale.
with_origin_ahead() {
  git init -q --bare "$T/origin.git"
  git -C "$T/src" remote add origin "$T/origin.git"
  git -C "$T/src" push -q origin main
  git clone -q "$T/origin.git" "$T/other"
  put "$T/other" README.md "merged since"; commit_all "$T/other" merged
  git -C "$T/other" push -q origin main
}

t_refuses_to_push_a_main_behind_origin() {
  with_origin_ahead
  if copy --push "$T/dest.git"; then fail "pushed a stale main"; return; fi
  grep -q "origin's main" "$T/out" || { fail "$(cat "$T/out")"; return; }
  ! dest_has_main || fail "main was created"
}

t_a_stale_main_is_only_a_warning_without_push() {
  with_origin_ahead
  copy "$T/dest.git" || { fail "$(cat "$T/out")"; return; }
  grep -q "origin's main" "$T/out" || fail "$(cat "$T/out")"
}

t_refuses_to_push_when_origin_cannot_be_read() {
  git -C "$T/src" remote add origin "$T/missing.git"
  if copy --push "$T/dest.git"; then fail "pushed without knowing origin's main"; return; fi
  grep -q "could not read origin's main" "$T/out" || fail "$(cat "$T/out")"
}

t_a_main_equal_to_origins_pushes() {
  git init -q --bare "$T/origin.git"
  git -C "$T/src" remote add origin "$T/origin.git"
  git -C "$T/src" push -q origin main
  copy --push "$T/dest.git" || fail "$(cat "$T/out")"
}

t_a_named_revision_is_not_compared_with_origin() {
  with_origin_ahead
  copy --push "$T/dest.git" main || fail "$(cat "$T/out")"
}

t_comparing_with_origin_moves_no_ref() {
  with_origin_ahead
  local before
  before="$(git -C "$T/src" for-each-ref)"
  copy "$T/dest.git"
  assert_eq "$(git -C "$T/src" for-each-ref)" "$before"
}

run_tests "$@"
