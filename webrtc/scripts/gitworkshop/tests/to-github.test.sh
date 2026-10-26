#!/usr/bin/env bash
#
# Offline tests for to-github.sh and lib/restore-identities.py. "GitHub" and
# "gitworkshop" are bare repositories in a temporary folder that start, as on
# migration day, from the same single team commit; the authors file is a
# temporary one, so nothing here reaches a network or the real authors file.
#
# Usage:
#   bash webrtc/scripts/gitworkshop/tests/to-github.test.sh [name-filter]

set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

SCRIPT="$TOOLS/to-github.sh"
NPUB="npub1qpzry9x8gf2tvdw0s3jn54khce6mua7lqpzry9x8gf2tvdw0s3jn54khce"
NPUB3="$OTHER_NPUB"
NPUB4="npub1$(printf 'p%.0s' $(seq 58))"
GH="12345+octo-you@users.noreply.github.com"
LAPTOP="you@laptop.local"

commit_in() {
  GIT_AUTHOR_NAME="$2" GIT_AUTHOR_EMAIL="$3" GIT_COMMITTER_NAME="$4" GIT_COMMITTER_EMAIL="$5" \
    git -C "$1" commit -q --allow-empty -m "${6:-c$RANDOM$RANDOM}"
}
# A commit as a merge on gitworkshop leaves it: on top of what it holds, pushed.
on_gitworkshop() {
  git -C "$T/gwc" fetch -q origin && git -C "$T/gwc" reset -q --hard origin/main \
    && commit_in "$T/gwc" "$@" && git -C "$T/gwc" push -q origin HEAD:main
}
as_you() { on_gitworkshop "$NPUB" "$NPUB" "$NPUB" "$NPUB" "$@"; }

back() { (cd "$T/work" && "$SCRIPT" "$@") >"$T/out" 2>&1; }
gh_log() { git -C "$T/gh.git" log -1 --format="$1" "${2:-main}"; }
gh_tip() { git -C "$T/gh.git" rev-parse "${1:-main}"; }

setup_test() {
  export GITWORKSHOP_AUTHORS="$T/authors.txt"
  printf '# email username npub\n%s octo-you %s\n%s octo-you %s\n%s ana %s\n%s bo %s\n' \
    "$GH" "$NPUB" "$LAPTOP" "$NPUB" "ana@users.noreply.github.com" "$TEAM_NPUB" "bo@mail.example" "$TEAM_NPUB" \
    >"$GITWORKSHOP_AUTHORS"
  git init -q "$T/work"
  git init -q --bare "$T/gh.git"
  git init -q --bare "$T/gw.git"
  commit_in "$T/work" "$TEAM_NPUB" "$TEAM_NPUB" "$TEAM_NPUB" "$TEAM_NPUB" "MoreInLaw - Online"
  git -C "$T/work" push -q "$T/gh.git" HEAD:main
  git -C "$T/work" push -q "$T/gw.git" HEAD:main
  ROOT="$(git -C "$T/work" rev-parse HEAD)"
  git clone -q "$T/gw.git" "$T/gwc"
}

t_a_gitworkshop_commit_reaches_github_with_the_github_account() {
  as_you; back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_log '%an <%ae> | %cn <%ce>')" "octo-you <$GH> | octo-you <$GH>"
}

t_only_the_names_change() {
  as_you "a message
with a body"
  back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_log '%T %ad %cd %B' --date=raw)" "$(git -C "$T/gw.git" log -1 --format='%T %ad %cd %B' --date=raw main)"
}

t_the_single_commit_keeps_its_id() {
  as_you; back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_tip main~1)" "$ROOT"
}

t_the_single_commit_stays_the_teams_even_if_its_npub_has_a_github_account() {
  printf '%s octo-you %s\n%s team %s\n' "$GH" "$NPUB" "1+team@users.noreply.github.com" "$TEAM_NPUB" >"$GITWORKSHOP_AUTHORS"
  as_you; back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_tip main~1)" "$ROOT"
}

t_a_second_copy_fast_forwards_the_first() {
  as_you; back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  local first; first="$(gh_tip)"
  as_you; back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_tip main~1)" "$first"
}

t_a_merge_made_on_gitworkshop_arrives_whole() {
  git -C "$T/gwc" checkout -q -b feature
  commit_in "$T/gwc" "$NPUB" "$NPUB" "$NPUB" "$NPUB"
  commit_in "$T/gwc" "$NPUB" "$NPUB" "$NPUB" "$NPUB"
  git -C "$T/gwc" checkout -q main
  GIT_AUTHOR_NAME="$NPUB" GIT_AUTHOR_EMAIL="$NPUB" GIT_COMMITTER_NAME="$NPUB" GIT_COMMITTER_EMAIL="$NPUB" \
    git -C "$T/gwc" merge -q --no-ff -m "merge feature" feature
  git -C "$T/gwc" push -q origin main
  back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_log '%p' | wc -w)" 2 || return
  assert_eq "$(gh_tip main^1)" "$ROOT" || return
  assert_eq "$(git -C "$T/gh.git" log --format='%an <%ae>%n%cn <%ce>' "$ROOT..main" | sort -u)" "octo-you <$GH>"
}

t_a_commit_made_directly_on_github_is_refused_and_nothing_is_sent() {
  as_you
  commit_in "$T/work" octo-you "$GH" octo-you "$GH" && git -C "$T/work" push -q "$T/gh.git" HEAD:main
  local before; before="$(gh_tip)"
  if back --push "$T/gw.git" "$T/gh.git" main; then fail "copied over a commit made on GitHub"; return; fi
  grep -q "does not extend" "$T/out" || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_tip)" "$before"
}

t_an_unrelated_history_is_refused() {
  git -C "$T/gwc" checkout -q --orphan fresh
  commit_in "$T/gwc" "$NPUB" "$NPUB" "$NPUB" "$NPUB"
  git -C "$T/gwc" push -q -f origin fresh:main
  if back --push "$T/gw.git" "$T/gh.git" main; then fail "copied an unrelated history"; return; fi
  grep -q "does not extend" "$T/out" || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_tip)" "$ROOT"
}

# The authors file arrives after the first commits were mirrored: what already
# went keeps its id and its npub, so the mirror still fast-forwards.
t_an_author_added_after_a_copy_gets_only_their_later_commits_renamed() {
  on_gitworkshop teammate-c "$NPUB4" teammate-c "$NPUB4" early
  back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  local first; first="$(gh_tip)"
  printf '%s juan %s\n' 99+juan@users.noreply.github.com "$NPUB4" >>"$GITWORKSHOP_AUTHORS"
  on_gitworkshop "$NPUB4" "$NPUB4" "$NPUB4" "$NPUB4" later
  back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_tip main~1)" "$first" || return
  assert_eq "$(gh_log '%an <%ae>' main~1)" "teammate-c <$NPUB4>" || return
  assert_eq "$(gh_log '%an <%ae>')" "juan <99+juan@users.noreply.github.com>"
}

t_a_copy_with_a_different_authors_file_still_fast_forwards() {
  as_you; back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  local first; first="$(gh_tip)"
  printf '%s other %s\n' 7+other@users.noreply.github.com "$NPUB" >"$GITWORKSHOP_AUTHORS"
  as_you; back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_tip main~1)" "$first" || return
  assert_eq "$(gh_log '%an' main~1)" "octo-you" || return
  assert_eq "$(gh_log '%an')" "other"
}

t_the_fingerprint_is_printed() {
  as_you; back "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  grep -q "fingerprint [0-9a-f]\{12\}" "$T/out" || fail "$(cat "$T/out")"
}

t_a_missing_authors_file_is_refused() {
  as_you; rm "$GITWORKSHOP_AUTHORS"
  if back --push "$T/gw.git" "$T/gh.git" main; then fail "copied with no authors file"; return; fi
  grep -q "no authors file" "$T/out" || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_tip)" "$ROOT"
}

t_a_malformed_authors_line_is_refused() {
  as_you; echo "only two-words" >>"$GITWORKSHOP_AUTHORS"
  if back --push "$T/gw.git" "$T/gh.git" main; then fail "copied with a broken authors file"; return; fi
  grep -q "expected '<email> <username> <npub>'" "$T/out" || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_tip)" "$ROOT"
}

t_an_npub_with_no_single_github_identity_stays_an_npub_and_is_named() {
  on_gitworkshop "$TEAM_NPUB" "$TEAM_NPUB" "$TEAM_NPUB" "$TEAM_NPUB"
  back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_log '%an <%ae> | %cn <%ce>')" "$TEAM_NPUB <$TEAM_NPUB> | $TEAM_NPUB <$TEAM_NPUB>" || return
  grep -q "no single GitHub identity.*$TEAM_NPUB" "$T/out" || fail "$(cat "$T/out")"
}

t_an_npub_without_a_no_reply_line_stays_an_npub() {
  printf '%s solo %s\n' solo@mail.example "$NPUB4" >>"$GITWORKSHOP_AUTHORS"
  on_gitworkshop "$NPUB4" "$NPUB4" "$NPUB4" "$NPUB4"
  back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_log '%an <%ae>')" "$NPUB4 <$NPUB4>"
}

t_an_unlisted_identity_keeps_its_name() {
  on_gitworkshop "Juan D." juan@mail.example "Juan D." juan@mail.example
  back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_log '%an <%ae>')" "Juan D. <juan@mail.example>"
}

# Mostly app users whose suggestions were merged, who must not block the
# copy (the user, 2026-10-23, option C); a forgotten developer must still show.
t_an_unlisted_npub_goes_through_and_is_named() {
  on_gitworkshop "$NPUB3" "$NPUB3" "$NPUB3" "$NPUB3"
  back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_log '%an <%ae>')" "$NPUB3 <$NPUB3>" || return
  grep -q "not in the authors file.*$NPUB3" "$T/out" || fail "$(cat "$T/out")"
}

t_an_unlisted_npub_is_named_in_a_dry_run_too() {
  on_gitworkshop "$NPUB4" "$NPUB4@nostr" "$NPUB4" "$NPUB4@nostr"
  back "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  grep -q "not in the authors file.*$NPUB4" "$T/out" || fail "$(cat "$T/out")"
}

t_an_unlisted_npub_already_on_github_is_not_named_again() {
  on_gitworkshop "$NPUB3" "$NPUB3" "$NPUB3" "$NPUB3"
  back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  as_you; back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  if grep -q "not in the authors file" "$T/out"; then fail "$(cat "$T/out")"; fi
}

t_a_listed_npub_under_another_name_is_restored() {
  on_gitworkshop "teammate-c" "$NPUB" "Juan D." "$NPUB3"
  back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_log '%an <%ae> | %cn <%ce>')" "octo-you <$GH> | Juan D. <$NPUB3>"
}

# How `ngit pr merge` signs the merge commit.
t_an_npub_at_nostr_email_is_restored() {
  on_gitworkshop "$NPUB" "$NPUB@nostr" "$NPUB" "$NPUB@nostr"
  back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_log '%an <%ae> | %cn <%ce>')" "octo-you <$GH> | octo-you <$GH>"
}

t_a_signature_is_dropped_from_a_restored_commit() {
  as_you
  local signed
  signed="$(git -C "$T/gwc" cat-file commit HEAD \
    | awk '/^committer / && !done { print; print "gpgsig -----BEGIN PGP SIGNATURE-----"; print " fake"; print " -----END PGP SIGNATURE-----"; done=1; next } { print }' \
    | git -C "$T/gwc" hash-object -t commit -w --stdin)"
  git -C "$T/gwc" push -q -f origin "$signed:refs/heads/main"
  back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  if git -C "$T/gh.git" cat-file commit main | grep -q '^gpgsig'; then fail "kept a signature over other bytes"; fi
}

# The restored copy drops the signature, so a signed commit must still be
# recognised as the one already on GitHub.
t_a_signed_commit_already_mirrored_fast_forwards() {
  as_you
  local signed
  signed="$(git -C "$T/gwc" cat-file commit HEAD \
    | awk '/^committer / && !done { print; print "gpgsig -----BEGIN PGP SIGNATURE-----"; print " fake"; print " -----END PGP SIGNATURE-----"; done=1; next } { print }' \
    | git -C "$T/gwc" hash-object -t commit -w --stdin)"
  git -C "$T/gwc" push -q -f origin "$signed:refs/heads/main"
  back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  local first; first="$(gh_tip)"
  printf '%s other %s\n' 7+other@users.noreply.github.com "$NPUB" >"$GITWORKSHOP_AUTHORS"
  as_you; back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_tip main~1)" "$first"
}

t_without_push_nothing_is_sent() {
  as_you
  back "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  grep -q "Nothing sent" "$T/out" || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_tip)" "$ROOT"
}

t_nothing_new_on_gitworkshop_changes_nothing() {
  back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_tip)" "$ROOT"
}

t_a_nostr_destination_is_refused() {
  as_you
  if back --push "$T/gw.git" "nostr://$NPUB/autodrafter" main; then fail "accepted a nostr:// destination"; return; fi
  grep -q "refusing" "$T/out" || fail "$(cat "$T/out")"
}

t_a_forge_other_than_github_is_refused() {
  as_you
  if back --push "$T/gw.git" "https://gitlab.com/someone/repo.git" main; then fail "accepted another forge"; return; fi
  grep -q "refusing" "$T/out" || fail "$(cat "$T/out")"
}

t_onto_starts_a_new_scratch_branch() {
  as_you
  back --push --onto main "$T/gw.git" "$T/gh.git" main:mirror-test || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(gh_tip mirror-test~1)" "$ROOT" || return
  assert_eq "$(gh_tip)" "$ROOT"
}

t_a_missing_github_branch_without_onto_is_refused() {
  as_you
  if back --push "$T/gw.git" "$T/gh.git" main:mirror-test; then fail "started a branch from nothing"; return; fi
  grep -q -- "--onto" "$T/out" || fail "$(cat "$T/out")"
}

t_runs_from_outside_a_repository() {
  as_you
  mkdir "$T/elsewhere"
  (cd "$T/elsewhere" && "$SCRIPT" --push "$T/gw.git" "$T/gh.git" main) >"$T/out" 2>&1 \
    || { fail "$(cat "$T/out")"; return; }
  ! grep -qiE "alternate|object directory" "$T/out" || fail "$(cat "$T/out")" || return 1
  assert_eq "$(gh_log '%an <%ae>')" "octo-you <$GH>"
}

t_the_local_clone_is_untouched() {
  as_you
  local refs objects; refs="$(git -C "$T/work" show-ref)"; objects="$(git -C "$T/work" count-objects -v | grep '^count')"
  back --push "$T/gw.git" "$T/gh.git" main || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(git -C "$T/work" show-ref)" "$refs" || return
  assert_eq "$(git -C "$T/work" count-objects -v | grep '^count')" "$objects"
}

# ngit refuses to answer inside a bare repository, which once left every
# nostr:// source with no server to fetch from.
t_a_nostr_source_asks_ngit_for_its_servers_from_a_working_repository() {
  mkdir -p "$T/bin"
  cat >"$T/bin/ngit" <<'FAKE'
#!/usr/bin/env bash
[[ "$(git rev-parse --is-bare-repository)" == false ]] || { echo '{"command_status":"error"}'; exit 1; }
echo '{"selected_maintainer":"npub1x","identifier":"repo","grasp_servers":["grasp.invalid"]}'
FAKE
  chmod +x "$T/bin/ngit"
  PATH="$T/bin:$PATH" back "nostr://$NPUB/repo" "$T/gh.git" main
  grep -q "Fetching main from https://grasp.invalid/npub1x/repo.git" "$T/out" || fail "$(cat "$T/out")"
}

run_tests "${1:-}"
