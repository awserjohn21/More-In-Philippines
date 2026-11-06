#!/usr/bin/env bash
#
# Offline tests for import-history.sh and attach-history.sh: a small old
# repository (two roots, a merge, a signed commit, a "GitHub" committer) is
# rewritten to npubs and pushed as a branch, then a reader grafts it under a
# one-commit repository with the same files, the way MoreInLaw - Online's old
# history goes under 7e74f38. Destinations are local bare folders; nothing
# reaches a network.
#
# Usage:
#   bash webrtc/scripts/gitworkshop/tests/import-history.test.sh [name-filter]

set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

ALICE="npub1qpzry9x8gf2tvdw0s3jn54khce6mua7lqpzry9x8gf2tvdw0s3jn54khce"
BOB="npub1$(printf 'p%.0s' $(seq 58))"
CAROL="npub1$(printf 'z%.0s' $(seq 58))"
DAVE="npub1$(printf 'r%.0s' $(seq 58))"
IMPORT="$TOOLS/import-history.sh"
ATTACH="$TOOLS/attach-history.sh"

# $1 name, $2 email, $3 committer name, $4 committer email, rest: commit args.
commit_by() {
  local an="$1" ae="$2" cn="$3" ce="$4"
  shift 4
  GIT_AUTHOR_NAME="$an" GIT_AUTHOR_EMAIL="$ae" GIT_COMMITTER_NAME="$cn" GIT_COMMITTER_EMAIL="$ce" \
    git -C "$OLD" commit -q "$@"
}

setup_test() {
  OLD="$T/old"
  git init -q "$OLD"
  printf 'alice line\n' >"$OLD/f.txt"; git -C "$OLD" add -A
  commit_by Alice Alice@Example.COM Alice Alice@Example.COM -m "alice adds f"
  printf 'bob line\n' >>"$OLD/f.txt"; git -C "$OLD" add -A
  commit_by Bob bob@example.com GitHub noreply@github.com -m "bob adds a line"
  git -C "$OLD" switch -q -c topic
  printf 'carol line\n' >>"$OLD/f.txt"; git -C "$OLD" add -A
  commit_by Carol carol@example.com Carol carol@example.com -m "carol adds a line"
  git -C "$OLD" switch -q main
  git -C "$OLD" switch -q --orphan side
  printf 'dave file\n' >"$OLD/g.txt"; git -C "$OLD" add -A
  commit_by Dave dave@example.com Dave dave@example.com -m "dave starts a second root"
  git -C "$OLD" switch -q main
  GIT_AUTHOR_NAME=Carol GIT_AUTHOR_EMAIL=carol@example.com GIT_COMMITTER_NAME=Carol GIT_COMMITTER_EMAIL=carol@example.com \
    git -C "$OLD" merge -q --no-ff -m "merge topic" topic
  GIT_AUTHOR_NAME=Bob GIT_AUTHOR_EMAIL=bob@example.com GIT_COMMITTER_NAME=GitHub GIT_COMMITTER_EMAIL=noreply@github.com \
    git -C "$OLD" merge -q --no-ff --allow-unrelated-histories -m "merge side" side
  # A signature over the old bytes: the rewrite must drop it.
  local raw signed
  raw="$(git -C "$OLD" cat-file commit HEAD)"
  signed="$(printf '%s\n' "$raw" | sed '/^committer /a gpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----')"
  git -C "$OLD" update-ref refs/heads/main "$(printf '%s\n' "$signed" | git -C "$OLD" hash-object -t commit -w --stdin)"
  OLD_TIP="$(git -C "$OLD" rev-parse main)"

  cat >"$T/authors.txt" <<EOF
# a made-up history authors file
alice@example.com $ALICE
bob@example.com $BOB
carol@example.com $CAROL
dave@example.com $DAVE
noreply@github.com $TEAM_NPUB
EOF
  export GITWORKSHOP_HISTORY_AUTHORS="$T/authors.txt"

  # The one-commit repository: the old tip's files, then one more commit.
  NEW="$T/new"
  git init -q "$NEW"
  git -C "$NEW" fetch -q "$OLD" main
  local single
  single="$(GIT_AUTHOR_NAME=$TEAM_NPUB GIT_AUTHOR_EMAIL=$TEAM_NPUB GIT_COMMITTER_NAME=$TEAM_NPUB GIT_COMMITTER_EMAIL=$TEAM_NPUB \
    git -C "$NEW" commit-tree -m "chore: start from one commit" "$OLD_TIP^{tree}")"
  SINGLE="$single"
  git -C "$NEW" update-ref refs/heads/main "$single"
  git -C "$NEW" symbolic-ref HEAD refs/heads/main
  rm -f "$NEW/.git/FETCH_HEAD"
  git -C "$NEW" read-tree HEAD && git -C "$NEW" checkout-index -a
  printf 'later\n' >"$NEW/h.txt"; git -C "$NEW" add -A
  GIT_AUTHOR_NAME=$ALICE GIT_AUTHOR_EMAIL=$ALICE GIT_COMMITTER_NAME=$ALICE GIT_COMMITTER_EMAIL=$ALICE \
    git -C "$NEW" commit -q -m "later work"
  DEST="$T/dest.git"
  git init -q --bare "$DEST"
  git -C "$NEW" push -q "$DEST" main
}

run_import() { (cd "$NEW" && "$IMPORT" "$@") >"$T/out" 2>&1; }

# A clone of what was pushed, with the old history attached the way a reader does.
reader() {
  git clone -q -b main "$DEST" "$T/reader" 2>/dev/null
  (cd "$T/reader" && "$ATTACH") >"$T/attach.out" 2>&1 || { fail "$(cat "$T/attach.out")"; return 1; }
}

t_without_push_nothing_is_sent() {
  run_import "$OLD" "$OLD_TIP" "$DEST" || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(git -C "$DEST" for-each-ref refs/heads/history refs/replace | wc -l)" 0
}

t_the_push_is_a_branch_not_a_replace_ref() {
  run_import --push "$OLD" "$OLD_TIP" "$DEST" || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(git -C "$DEST" for-each-ref --format='%(refname)' refs/heads refs/replace | sort | tr '\n' ' ')" "refs/heads/history refs/heads/main "
}

t_a_plain_clone_stops_at_the_single_commit_until_attached() {
  run_import --push "$OLD" "$OLD_TIP" "$DEST" || { fail "$(cat "$T/out")"; return; }
  git clone -q -b main "$DEST" "$T/plain" 2>/dev/null
  assert_eq "$(git -C "$T/plain" rev-list --count main)" 2
}

t_attaching_twice_is_harmless() {
  run_import --push "$OLD" "$OLD_TIP" "$DEST" || { fail "$(cat "$T/out")"; return; }
  reader || return
  (cd "$T/reader" && "$ATTACH") >"$T/again.out" 2>&1 || { fail "$(cat "$T/again.out")"; return; }
  assert_eq "$(git -C "$T/reader" rev-list --count main)" "$(( $(git -C "$OLD" rev-list --count "$OLD_TIP") + 2 ))"
}

t_attaching_refuses_a_history_whose_files_differ() {
  run_import --push "$OLD" "$OLD_TIP" "$DEST" || { fail "$(cat "$T/out")"; return; }
  git init -q "$T/other"
  put "$T/other" z.txt "something else"
  GIT_AUTHOR_NAME=$TEAM_NPUB GIT_AUTHOR_EMAIL=$TEAM_NPUB GIT_COMMITTER_NAME=$TEAM_NPUB GIT_COMMITTER_EMAIL=$TEAM_NPUB commit_all "$T/other" unrelated
  git -C "$T/other" remote add origin "$DEST"
  (cd "$T/other" && "$ATTACH") >"$T/refused.out" 2>&1 && { fail "attached to the wrong repository"; return; }
  grep -q "files differ" "$T/refused.out" || fail "$(cat "$T/refused.out")"
}

t_every_author_and_committer_becomes_an_npub() {
  run_import --push "$OLD" "$OLD_TIP" "$DEST" || { fail "$(cat "$T/out")"; return; }
  reader
  local bad
  bad="$(git -C "$T/reader" log main --format='%an %ae%n%cn %ce' | awk '!($1 == $2 && $1 ~ /^npub1/)' | sort -u)"
  [[ -z "$bad" ]] || fail "not npubs: $bad"
}

t_authors_map_to_their_npub_and_github_becomes_the_team() {
  run_import --push "$OLD" "$OLD_TIP" "$DEST" || { fail "$(cat "$T/out")"; return; }
  reader
  assert_eq "$(git -C "$T/reader" log main --format='%s|%an' | grep '^bob adds' | cut -d'|' -f2)" "$BOB" || return
  assert_eq "$(git -C "$T/reader" log main --format='%s|%cn' | grep '^bob adds' | cut -d'|' -f2)" "$TEAM_NPUB" || return
  assert_eq "$(git -C "$T/reader" log main --format='%s|%an' | grep '^alice adds' | cut -d'|' -f2)" "$ALICE"
}

t_history_reaches_the_old_roots_and_keeps_shape() {
  run_import --push "$OLD" "$OLD_TIP" "$DEST" || { fail "$(cat "$T/out")"; return; }
  reader
  # old commits + the single commit + the later one
  assert_eq "$(git -C "$T/reader" rev-list --count main)" "$(( $(git -C "$OLD" rev-list --count "$OLD_TIP") + 2 ))" || return
  assert_eq "$(git -C "$T/reader" rev-list --merges --count main)" "$(git -C "$OLD" rev-list --merges --count "$OLD_TIP")" || return
  assert_eq "$(git -C "$T/reader" rev-list --max-parents=0 main | wc -l)" 2 || return
  assert_eq "$(git -C "$T/reader" log main --format=%s | sort | md5sum)" \
    "$( { git -C "$OLD" log "$OLD_TIP" --format=%s; echo "chore: start from one commit"; echo "later work"; } | sort | md5sum)"
}

t_dates_trees_and_messages_are_kept() {
  run_import --push "$OLD" "$OLD_TIP" "$DEST" || { fail "$(cat "$T/out")"; return; }
  reader
  assert_eq "$(git -C "$T/reader" log main --skip=2 --format='%s|%at|%ct|%T' | sort | md5sum)" \
    "$(git -C "$OLD" log "$OLD_TIP" --format='%s|%at|%ct|%T' | sort | md5sum)"
}

t_blame_credits_the_mapped_npub() {
  run_import --push "$OLD" "$OLD_TIP" "$DEST" || { fail "$(cat "$T/out")"; return; }
  reader
  git -C "$T/reader" switch -q main
  assert_eq "$(git -C "$T/reader" blame --line-porcelain f.txt | awk '/^author /{print $2}' | tr '\n' ' ')" "$ALICE $BOB $CAROL "
}

t_a_note_after_an_entry_is_ignored() {
  sed -i "s/^bob@example.com \(.*\)$/bob@example.com \1   # Bob, 2 commits/" "$T/authors.txt"
  run_import --push "$OLD" "$OLD_TIP" "$DEST" || fail "$(cat "$T/out")"
}

# GitHub's signed copies of the same commit: only the signature told them apart.
t_signed_twins_become_one_commit_and_a_merge_of_them_keeps_one_parent() {
  local x xs m raw
  export GIT_AUTHOR_NAME=Bob GIT_AUTHOR_EMAIL=bob@example.com GIT_COMMITTER_NAME=GitHub GIT_COMMITTER_EMAIL=noreply@github.com
  export GIT_AUTHOR_DATE="1700000000 +0000" GIT_COMMITTER_DATE="1700000000 +0000"
  x="$(git -C "$OLD" commit-tree -m twin -p "$OLD_TIP" "$OLD_TIP^{tree}")"
  raw="$(git -C "$OLD" cat-file commit "$x")"
  xs="$(printf '%s\n' "$raw" | sed '/^committer /a gpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----' \
    | git -C "$OLD" hash-object -t commit -w --stdin)"
  m="$(git -C "$OLD" commit-tree -m "merge twins" -p "$x" -p "$xs" "$OLD_TIP^{tree}")"
  run_import --push "$OLD" "$m" "$DEST" || { fail "$(cat "$T/out")"; return; }
  grep -q "differed only in a signature" "$T/out" || { fail "$(cat "$T/out")"; return; }
  reader
  assert_eq "$(git -C "$T/reader" rev-list --parents main | awk 'NF>2{delete s; for(i=2;i<=NF;i++) if(s[$i]++){c++; break}} END{print c+0}')" 0 || return
  assert_eq "$(git -C "$T/reader" log main --format=%s | grep -c '^twin$')" 1
}

t_a_line_still_marked_needs_npub_counts_as_unlisted() {
  sed -i "s/^dave@example.com .*/dave@example.com NEEDS_NPUB/" "$T/authors.txt"
  run_import --push "$OLD" "$OLD_TIP" "$DEST" && { fail "went through"; return; }
  grep -q "no npub for dave@example.com" "$T/out" || fail "$(cat "$T/out")"
}

t_a_signature_is_dropped() {
  run_import --push "$OLD" "$OLD_TIP" "$DEST" || { fail "$(cat "$T/out")"; return; }
  reader
  assert_eq "$(git -C "$T/reader" log main --format='%G?' | sort -u)" "N"
  ! git -C "$T/reader" cat-file commit "$(git -C "$T/reader" rev-list main | sed -n 3p)" | grep -q '^gpgsig'
}

t_an_unmapped_email_aborts_naming_it_and_sends_nothing() {
  grep -v '^dave@' "$T/authors.txt" >"$T/short.txt"
  GITWORKSHOP_HISTORY_AUTHORS="$T/short.txt" run_import --push "$OLD" "$OLD_TIP" "$DEST" && { fail "went through"; return; }
  grep -q "dave@example.com" "$T/out" || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(git -C "$DEST" for-each-ref refs/heads/history | wc -l)" 0
}

t_a_tip_whose_files_differ_from_the_single_commit_is_refused() {
  printf 'drift\n' >"$OLD/f.txt"; git -C "$OLD" add -A
  commit_by Alice alice@example.com Alice alice@example.com -m drift
  run_import --push "$OLD" main "$DEST" && { fail "went through"; return; }
  grep -q "files differ" "$T/out" || fail "$(cat "$T/out")"
}

t_a_github_or_other_destination_is_refused() {
  run_import --push "$OLD" "$OLD_TIP" https://github.com/x/y.git && { fail "went through"; return; }
  grep -q "refusing" "$T/out" || fail "$(cat "$T/out")"
}

t_an_npub_author_passes_through_and_nothing_here_moves() {
  local before
  before="$(git -C "$NEW" for-each-ref | md5sum)"
  run_import --push "$OLD" "$OLD_TIP" "$DEST" || { fail "$(cat "$T/out")"; return; }
  assert_eq "$(git -C "$NEW" for-each-ref | md5sum)" "$before"
}

run_tests "$@"
