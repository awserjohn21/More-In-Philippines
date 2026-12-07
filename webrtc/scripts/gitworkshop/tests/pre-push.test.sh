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

# A developer's npub, the identity every commit in these tests carries unless a test says otherwise.
DEV_NPUB="npub1qpzry9x8gf2tvdw0s3jn54khce6mua7lqpzry9x8gf2tvdw0s3jn54khce"
GH="12345+octo@users.noreply.github.com"

setup_test() {
  unset GITWORKSHOP_OLD_ROOT
  git init -q "$T/src"
  git -C "$T/src" config user.name "$DEV_NPUB"
  git -C "$T/src" config user.email "$DEV_NPUB"
  put "$T/src" README.md "MIL - Online"; commit_all "$T/src" root
  cp "$TOOLS/hooks/pre-push" "$T/src/.git/hooks/pre-push"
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

# Real data, secrets and GitHub history are no longer refused (GD.2 reversed,
# 2026-11-06): the identity check is the only one left.
t_real_data_and_secrets_are_no_longer_refused() {
  put "$T/src" docs/note.md "ask $REAL_NPUB"; put "$T/src" db_backups/old.dump "x"; commit_all "$T/src"
  gpush "$GW" main || fail "$(cat "$T/out")"
}

t_a_push_carrying_github_history_passes_when_every_identity_is_an_npub() {
  git -C "$T/src" remote add github https://github.com/main-dev-gh/MIL-Online.git
  git -C "$T/src" update-ref refs/remotes/github/main HEAD
  gpush "$GW" main || { fail "$(cat "$T/out")"; return; }
  gw_has main || fail "main was not pushed"
}

t_github_history_with_a_name_is_still_refused_on_the_identity() {
  commit_as octo "$GH" octo "$GH"
  git -C "$T/src" remote add github https://github.com/main-dev-gh/MIL-Online.git
  git -C "$T/src" update-ref refs/remotes/github/main HEAD
  identity_refused
}

t_a_replace_ref_with_a_non_npub_commit_is_refused() {
  local old new
  old=$(git -C "$T/src" rev-parse HEAD)
  new=$(GIT_AUTHOR_NAME=octo GIT_AUTHOR_EMAIL="$GH" GIT_COMMITTER_NAME=octo GIT_COMMITTER_EMAIL="$GH" \
    git -C "$T/src" commit-tree -m graft -p "$old" "$old^{tree}")
  git -C "$T/src" update-ref "refs/replace/$old" "$new"
  if gpush "$GW" "refs/replace/$old"; then fail "pushed a replace ref"; return; fi
  grep -q "not an npub" "$T/out" || fail "$(cat "$T/out")"
}

t_a_replace_ref_of_npub_commits_pushes() {
  local old new
  old=$(git -C "$T/src" rev-parse HEAD)
  new=$(GIT_AUTHOR_NAME="$DEV_NPUB" GIT_AUTHOR_EMAIL="$DEV_NPUB" GIT_COMMITTER_NAME="$DEV_NPUB" GIT_COMMITTER_EMAIL="$DEV_NPUB" \
    git -C "$T/src" commit-tree -m graft -p "$old" "$old^{tree}")
  git -C "$T/src" update-ref "refs/replace/$old" "$new"
  gpush "$GW" "refs/replace/$old" || { fail "$(cat "$T/out")"; return; }
  gw_has "refs/replace/$old" || fail "the replace ref was not pushed"
}

t_a_deletion_is_not_checked() {
  gpush "$GW" main:topic || { fail "$(cat "$T/out")"; return; }
  gpush "$GW" :topic || fail "$(cat "$T/out")"
}

# The join (join-history.sh, 2026-11-16): src's root stands in for the old single commit,
# and an unrelated npub commit for the joined main the remote serves afterwards.
joined_remote() {
  export GITWORKSHOP_OLD_ROOT
  GITWORKSHOP_OLD_ROOT="$(git -C "$T/src" rev-list --max-parents=0 main)"
  git -C "$T/src" remote add gw "$GW"
  local joined
  joined="$(GIT_AUTHOR_NAME=$DEV_NPUB GIT_AUTHOR_EMAIL=$DEV_NPUB GIT_COMMITTER_NAME=$DEV_NPUB GIT_COMMITTER_EMAIL=$DEV_NPUB \
    git -C "$T/src" commit-tree -m "joined" "$(git -C "$T/src" rev-parse 'main^{tree}')")"
  git -C "$T/src" update-ref refs/heads/joined "$joined"
  git -C "$T/src" update-ref refs/remotes/gw/main "${1:-$joined}"
}

t_after_the_join_a_branch_on_the_old_history_is_refused() {
  joined_remote
  if gpush gw main:dev-old; then fail "pushed the old history after the join"; return; fi
  grep -q "re-clone" "$T/out" || { fail "$(cat "$T/out")"; return; }
  ! gw_has dev-old || fail "dev-old was pushed"
}

t_after_the_join_a_branch_on_the_joined_history_pushes() {
  joined_remote
  gpush gw joined:main || fail "$(cat "$T/out")"
}

t_before_the_join_the_old_history_still_pushes() {
  joined_remote "$(git -C "$T/src" rev-parse main)"
  gpush gw main || fail "$(cat "$T/out")"
}

run_tests "$@"
