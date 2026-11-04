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

# A developer's npub, in no real file, so only the identity check can refuse it.
DEV_NPUB="npub1qpzry9x8gf2tvdw0s3jn54khce6mua7lqpzry9x8gf2tvdw0s3jn54khce"
GH="12345+octo@users.noreply.github.com"

setup_test() {
  git init -q "$T/src"
  git -C "$T/src" config user.name "$DEV_NPUB"
  git -C "$T/src" config user.email "$DEV_NPUB"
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

commit_as() {
  GIT_AUTHOR_NAME="$1" GIT_AUTHOR_EMAIL="$2" GIT_COMMITTER_NAME="$3" GIT_COMMITTER_EMAIL="$4" \
    git -C "$T/src" commit -q --allow-empty -m "c$RANDOM"
}
identity_refused() {
  if gpush "$GW" "${1:-main}"; then fail "pushed, expected a refusal"; return; fi
  grep -q "not an npub" "$T/out" || { fail "$(cat "$T/out")"; return; }
  ! gw_has "${1:-main}" || fail "${1:-main} was pushed"
}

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

# No commit holds these objects, so only the tag reaches them.
t_a_real_value_in_a_blob_only_a_tag_names_is_refused() {
  local blob
  blob=$(printf 'ask %s\n' "$REAL_NPUB" | git -C "$T/src" hash-object -w --stdin)
  git -C "$T/src" tag -a data -m data "$blob"
  if gpush "$GW" data; then fail "pushed a real npub in a tagged blob"; return; fi
  grep -q "npub" "$T/out" || { fail "$(cat "$T/out")"; return; }
  ! gw_has data || fail "data was pushed"
}

t_a_real_value_in_a_tree_only_a_tag_names_is_refused() {
  local blob tree
  blob=$(printf 'ask %s\n' "$REAL_NPUB" | git -C "$T/src" hash-object -w --stdin)
  tree=$(printf '100644 blob %s\tsecret/note.md\n' "$blob" | sed 's|secret/||' | git -C "$T/src" mktree)
  tree=$(printf '040000 tree %s\tsecret\n' "$tree" | git -C "$T/src" mktree)
  git -C "$T/src" tag -a data -m data "$tree"
  if gpush "$GW" data; then fail "pushed a real npub in a tagged tree"; return; fi
  grep -q "secret/note.md" "$T/out" || { fail "$(cat "$T/out")"; return; }
  ! gw_has data || fail "data was pushed"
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

t_no_real_files_skips_the_comparison_with_a_warning() {
  unset GITWORKSHOP_REAL_DUMP GITWORKSHOP_REAL_POSTMAN
  gpush "$GW" main || { fail "$(cat "$T/out")"; return; }
  grep -q "skipping the real-data comparison" "$T/out" || fail "no warning: $(cat "$T/out")"
}

t_no_real_files_still_refuses_a_name_that_is_not_an_npub() {
  unset GITWORKSHOP_REAL_DUMP GITWORKSHOP_REAL_POSTMAN
  GIT_AUTHOR_NAME="Juan D." GIT_AUTHOR_EMAIL=juan@gmail.com GIT_COMMITTER_NAME="Juan D." GIT_COMMITTER_EMAIL=juan@gmail.com \
    git -C "$T/src" commit -q --allow-empty -m "by a person"
  if gpush "$GW" main; then fail "pushed a real name"; return; fi
  grep -q "not an npub" "$T/out" || fail "$(cat "$T/out")"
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

t_real_files_that_are_the_made_up_copy_are_skipped_with_a_warning() {
  mkdir -p "$T/src/webrtc/ci/ngit/db"
  cp "$FIX/made-up.sql" "$T/src/webrtc/ci/ngit/db/dump.sql"
  cp "$FIX/made-up.sql" "$T/private/dump.sql"
  gpush "$GW" main || { fail "$(cat "$T/out")"; return; }
  grep -q "skipping the real-data comparison" "$T/out" || fail "no warning: $(cat "$T/out")"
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

t_a_github_identity_is_refused() { commit_as octo "$GH" octo "$GH"; identity_refused; }

t_an_npub_email_under_another_name_is_refused() { commit_as octo "$DEV_NPUB" octo "$DEV_NPUB"; identity_refused; }

t_a_committer_who_is_not_an_npub_is_refused() { commit_as "$DEV_NPUB" "$DEV_NPUB" octo "$GH"; identity_refused; }

t_two_different_npubs_as_name_and_email_are_refused() {
  commit_as "$TEAM_NPUB" "$DEV_NPUB" "$DEV_NPUB" "$DEV_NPUB"; identity_refused
}

t_something_shaped_like_an_npub_but_too_short_is_refused() {
  commit_as npub1abc npub1abc npub1abc npub1abc; identity_refused
}

t_an_npub_with_a_letter_bech32_lacks_is_refused() {
  local bad="npub1$(printf 'b%.0s' $(seq 58))"
  commit_as "$bad" "$bad" "$bad" "$bad"; identity_refused
}

t_one_bad_commit_among_many_is_found() {
  local you=("$DEV_NPUB" "$DEV_NPUB" "$DEV_NPUB" "$DEV_NPUB")
  commit_as "${you[@]}"; commit_as octo "$GH" octo "$GH"; commit_as "${you[@]}"
  identity_refused
}

t_the_refusal_names_the_commit_and_says_to_fetch() {
  commit_as octo "$GH" octo "$GH"
  identity_refused || return
  grep -q "$(git -C "$T/src" rev-parse --short=7 HEAD).* octo <$GH>" "$T/out" || { fail "$(cat "$T/out")"; return; }
  grep -q "git fetch" "$T/out" || fail "$(cat "$T/out")"
}

t_an_annotated_tag_by_a_non_npub_tagger_is_refused() {
  GIT_COMMITTER_NAME=octo GIT_COMMITTER_EMAIL="$GH" git -C "$T/src" tag -a v1 -m v1
  identity_refused v1
}

t_an_annotated_tag_by_an_npub_pushes() {
  git -C "$T/src" tag -a v1 -m v1
  gpush "$GW" v1 || fail "$(cat "$T/out")"
}

t_a_tagger_line_in_a_tags_message_is_not_read() {
  git -C "$T/src" tag -a v1 -m "tagger octo <$GH> 0 +0000"
  gpush "$GW" v1 || fail "$(cat "$T/out")"
}

t_identities_gitworkshop_already_has_are_not_checked_again() {
  git -C "$T/src" remote add gw "$GW"
  commit_as octo "$GH" octo "$GH"
  gpush --no-verify gw main || { fail "$(cat "$T/out")"; return; }
  commit_as "$DEV_NPUB" "$DEV_NPUB" "$DEV_NPUB" "$DEV_NPUB"
  gpush gw main || fail "$(cat "$T/out")"
}

# The Merge button's commit arrives by fetch; only the local merge is new.
merge_a_submission() {
  git -C "$T/src" remote add gw "$GW"
  git -C "$T/src" switch -q -c pr/topic
  commit_as "Display Name" "$DEV_NPUB" "Display Name" "$DEV_NPUB"
  gpush --no-verify gw pr/topic || { fail "$(cat "$T/out")"; return 1; }
  [[ "${1:-}" == fetched ]] || git -C "$T/src" update-ref -d refs/remotes/gw/pr/topic
  git -C "$T/src" switch -q main
  git -C "$T/src" merge -q --no-ff -m merge pr/topic
}

t_merging_a_fetched_pull_request_checks_only_the_merge() {
  merge_a_submission fetched || return
  gpush gw main || fail "$(cat "$T/out")"
}

t_merging_a_pull_request_this_clone_never_fetched_is_refused() {
  merge_a_submission || return
  if gpush gw main; then fail "pushed the submission's identity"; return; fi
  grep -q "Display Name <$DEV_NPUB>" "$T/out" || fail "$(cat "$T/out")"
}

# An old guard moved aside by a reinstall used to be run as its own "previous" hook, forever.
t_an_old_guard_left_as_previous_is_not_run() {
  cp "$TOOLS/hooks/pre-push" "$T/src/.git/hooks/pre-push.previous"
  timeout 20 git -C "$T/src" push "$T/plain.git" main >"$T/out" 2>&1 \
    || { fail "hung or refused: $(cat "$T/out")"; return; }
}

t_a_foreign_previous_hook_still_runs_and_can_refuse() {
  printf '#!/bin/sh\nexit 1\n' >"$T/src/.git/hooks/pre-push.previous"
  chmod +x "$T/src/.git/hooks/pre-push.previous"
  if timeout 20 git -C "$T/src" push "$T/plain.git" main >"$T/out" 2>&1; then
    fail "ignored the foreign previous hook's refusal"
  fi
}

t_other_remotes_do_not_check_identities() {
  commit_as octo "$GH" octo "$GH"
  gpush "$T/plain.git" main || fail "$(cat "$T/out")"
}

t_github_history_is_named_before_its_identities() {
  commit_as octo "$GH" octo "$GH"
  git -C "$T/src" remote add github https://github.com/main-dev-gh/MIL-Online.git
  git -C "$T/src" update-ref refs/remotes/github/main HEAD
  if gpush "$GW" main; then fail "pushed GitHub's history"; return; fi
  grep -q "to-gitworkshop.sh" "$T/out" || fail "$(cat "$T/out")"
}

run_tests "$@"
