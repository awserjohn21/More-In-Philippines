#!/usr/bin/env bash
#
# Offline tests for auto-to-philippines.sh. A bare repository in a temporary folder stands in
# for MoreInLaw's team repository, and a fake to-philippines.sh logs each call to $T/calls and
# exits with $FAKE_EXIT, so nothing is built or sent.
#
# Usage:
#   bash webrtc/scripts/philippines/tests/auto-to-philippines.test.sh [name-filter]

set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../auto-to-philippines.sh"
ROOT_TMP="${TMPDIR:-/tmp}"
PASS=0
FAIL=0

fail() { echo "    $*"; return 1; }
calls() { cat "$T/calls" 2>/dev/null; }
count() { local n; n=$(calls | grep -c -- "$1"); echo "$n"; }

setup_test() {
  export T
  export GIT_CONFIG_GLOBAL="$T/gitconfig" GIT_CONFIG_NOSYSTEM=1
  git config --global init.defaultBranch main
  git config --global user.name tester
  git config --global user.email tester@example.invalid
  git init -q "$T/work"
  echo one >"$T/work/f" && git -C "$T/work" add f && git -C "$T/work" commit -q -m one
  git init -q --bare "$T/team.git"
  git -C "$T/work" push -q "$T/team.git" main
  cat >"$T/fake-ph" <<'EOF'
#!/usr/bin/env bash
echo "ph $* | at=$(git rev-parse HEAD) | team=${TEAM_REPO_URL:-}" >>"$T/calls"
exit "${FAKE_EXIT:-0}"
EOF
  chmod +x "$T/fake-ph"
  export PH_SYNC_CMD="$T/fake-ph" PH_SYNC_STATE="$T/state" TEAM_REPO_URL="$T/team.git"
  unset FAKE_EXIT PH_SYNC_MAX_TRIES
  DAY=0
}

# Tags made in the same second would tie on date, so each gets its own day.
release() {
  echo "$RANDOM" >"$T/work/f" && git -C "$T/work" commit -qam "for $1"
  DAY=$((DAY + 1))
  GIT_COMMITTER_DATE="2026-11-$(printf %02d "$DAY")T10:00:00Z" \
    git -C "$T/work" tag -a "$1" -m "MoreInLaw $1"
  git -C "$T/work" push -q "$T/team.git" main "$1"
  git -C "$T/work" rev-parse HEAD
}

watch() { "$SCRIPT" >"$T/out" 2>&1; }

t_no_release_yet_sends_nothing() {
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count '^ph') == 0 ]] || { fail "$(calls)"; return; }
  grep -q "no release" "$T/out" || fail "$(cat "$T/out")"
}

t_sends_the_newest_release_once() {
  local sha
  sha=$(release v0.1.0)
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count "^ph --push v0.1.0 | at=$sha | team=$T/state/mirror$") == 1 ]] || { fail "$(calls)"; return; }
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count '^ph') == 1 ]] || fail "sent the same release again: $(calls)"
}

t_the_newest_release_is_the_last_one_made() {
  release v0.10.0 >/dev/null
  release v0.9.0 >/dev/null
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count '^ph --push v0.9.0 ') == 1 ]] || fail "$(calls)"
}

t_a_new_release_is_sent() {
  release v0.1.0 >/dev/null
  watch
  release v0.2.0 >/dev/null
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count '^ph --push v0.2.0 ') == 1 ]] || fail "$(calls)"
}

t_a_commit_on_main_without_a_release_is_not_sent() {
  release v0.1.0 >/dev/null
  watch
  echo more >"$T/work/f" && git -C "$T/work" commit -qam more && git -C "$T/work" push -q "$T/team.git" main
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count '^ph') == 1 ]] || fail "$(calls)"
}

# to-philippines.sh's 4: a relay or the push failed, nothing changed on More-In-Philippines.
t_a_failed_relay_is_tried_again() {
  release v0.1.0 >/dev/null
  if FAKE_EXIT=4 watch; then fail "reported success"; return; fi
  grep -q "try 1 of 3" "$T/out" || { fail "$(cat "$T/out")"; return; }
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count '^ph --push v0.1.0 ') == 2 ]] || fail "not tried again: $(calls)"
}

t_gives_up_on_a_release_after_max_tries() {
  release v0.1.0 >/dev/null
  local i
  for i in 1 2 3; do
    if FAKE_EXIT=4 watch; then fail "try $i reported success"; return; fi
  done
  grep -q "gave up" "$T/out" || { fail "$(cat "$T/out")"; return; }
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count '^ph') == 3 ]] || fail "tried more than 3 times: $(calls)"
}

# to-philippines.sh's 5: the strip patch or check-ph.sh failed, and only a person can fix that.
t_a_strip_failure_is_not_retried() {
  release v0.1.0 >/dev/null
  if FAKE_EXIT=5 watch; then fail "reported success"; return; fi
  grep -q "refresh" "$T/out" || { fail "$(cat "$T/out")"; return; }
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count '^ph') == 1 ]] || fail "retried: $(calls)"
}

t_a_new_release_after_a_failure_is_sent() {
  release v0.1.0 >/dev/null
  FAKE_EXIT=5 watch
  release v0.2.0 >/dev/null
  watch || { fail "$(cat "$T/out")"; return; }
  [[ $(count '^ph --push v0.2.0 ') == 1 ]] || fail "$(calls)"
}

t_skips_while_another_run_holds_the_lock() {
  release v0.1.0 >/dev/null
  mkdir -p "$T/state"
  exec 9>"$T/state/lock"
  flock 9
  watch || { exec 9>&-; fail "$(cat "$T/out")"; return; }
  exec 9>&-
  [[ $(count '^ph') == 0 ]] || fail "ran beside another run: $(calls)"
}

t_an_unreachable_repository_fails_and_records_nothing() {
  TEAM_REPO_URL="$T/missing.git" watch; local s=$?
  [[ $s != 0 ]] || { fail "reported success"; return; }
  [[ $(count '^ph') == 0 ]] || { fail "$(calls)"; return; }
  [[ ! -s "$T/state/released" ]] || fail "recorded: $(cat "$T/state/released")"
}

# git runs git-remote-hang for a hang:: address; it never answers, like the stuck relay of
# 2026-12-04 that held every run until systemd killed it at 30 minutes.
t_a_hung_mirror_fetch_times_out_and_records_nothing() {
  watch || { fail "first run: $(cat "$T/out")"; return; }
  release v0.1.0 >/dev/null
  mkdir -p "$T/bin"
  printf '#!/usr/bin/env bash\nexec sleep 60\n' >"$T/bin/git-remote-hang"
  chmod +x "$T/bin/git-remote-hang"
  local start=$SECONDS
  PATH="$T/bin:$PATH" PH_NET_TIMEOUT=2 TEAM_REPO_URL="hang::x" watch && { fail "succeeded: $(cat "$T/out")"; return; }
  (( SECONDS - start < 20 )) || { fail "took $((SECONDS - start))s"; return; }
  [[ $(count '^ph') == 0 ]] || { fail "$(calls)"; return; }
  [[ ! -e "$T/state/released" && ! -e "$T/state/tries" ]] || fail "recorded: $(ls "$T/state")"
}

run_tests() {
  local t
  for t in $(declare -F | awk '{print $3}' | grep '^t_'); do
    [[ -z "${1:-}" || "$t" == *"$1"* ]] || continue
    T="$(mktemp -d "$ROOT_TMP/auto-to-philippines-test.XXXXXXXX")"
    if (setup_test >"$T/why" 2>&1 && "$t" >"$T/why" 2>&1); then
      PASS=$((PASS + 1)); echo "PASS $t"
    else
      FAIL=$((FAIL + 1)); echo "FAIL $t"; cat "$T/why"
    fi
    rm -rf -- "$T"
  done
  echo "$PASS passed, $FAIL failed"
  [[ "$FAIL" == 0 ]]
}

run_tests "${1:-}"
