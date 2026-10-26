# Shared by the gitworkshop script tests: made-up fixtures and the runner.
# Every "real" value is made up (the guard's own test values), and every
# repository is a temporary one, so nothing here reaches a network, the real
# dump.sql or ~/.gitconfig.

TOOLS="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT_TMP="${TMPDIR:-/tmp}"
REAL_NPUB="npub1qu2zzt3mfp2kymmu3xt28v9aett7fu07pvvz2v3lf3vkvuuq3kdqj99uqm"
MADE_UP_NPUB="npub1pcdjsd2zfawxja5rjzw64d7y680wh7q9zg0jcw2x2dsx6758jjsse4cnpn"
OTHER_NPUB="npub1$(printf 'q%.0s' $(seq 58))"
TEAM_NPUB="npub10s66qv7qjlrvpscqt87nguln2ug69d39j2qnk74agkgz07dswhvs0hw08v"
PASS=0
FAIL=0

fail() { echo "    $*"; return 1; }
assert_eq() { [[ "$1" == "$2" ]] || fail "got '$1', expected '$2'"; }

# A dump.sql the guard accepts (every personal column present), whose one
# users row has the given npub.
dump_with_npub() {
  python3 -I -B - "$TOOLS/test_check_no_real_data.py" "$1" <<'PY'
import importlib.util, sys
spec = importlib.util.spec_from_file_location("t", sys.argv[1])
t = importlib.util.module_from_spec(spec)
spec.loader.exec_module(t)
sys.stdout.write(t.make_dump({("users", "npub"): sys.argv[2]}))
PY
}

FIX="$(mktemp -d "$ROOT_TMP/gitworkshop-fixtures.XXXXXXXX")"
trap 'rm -rf -- "$FIX"' EXIT
dump_with_npub "$REAL_NPUB" >"$FIX/real.sql"
dump_with_npub "$MADE_UP_NPUB" >"$FIX/made-up.sql"
dump_with_npub "$OTHER_NPUB" >"$FIX/other.sql"

put() { mkdir -p "$(dirname "$1/$2")" && printf '%s\n' "$3" >"$1/$2"; }
commit_all() { git -C "$1" add -A && git -C "$1" commit -q -m "${2:-c$RANDOM}"; }

# A clone shaped like MoreInLaw - Online's: the real files, their made-up copies in
# webrtc/ci/ngit/, and an executable script whose mode must survive a copy.
make_source() {
  git init -q "$1"
  mkdir -p "$1/webrtc/db" "$1/webrtc/ci/ngit/db"
  cp "$FIX/real.sql" "$1/webrtc/db/dump.sql"
  cp "$FIX/made-up.sql" "$1/webrtc/ci/ngit/db/dump.sql"
  put "$1" webrtc/postman/collections/auth.json "{\"npub\": \"$REAL_NPUB\"}"
  put "$1" webrtc/ci/ngit/postman/collections/auth.json "{\"npub\": \"$MADE_UP_NPUB\"}"
  put "$1" README.md "MIL - Online"
  put "$1" webrtc/run.sh "#!/bin/sh"
  chmod 755 "$1/webrtc/run.sh"
  commit_all "$1" root
}

# Runs every t_* function (or those matching $1), each in a fresh $T.
run_tests() {
  local t
  for t in $(declare -F | awk '{print $3}' | grep '^t_'); do
    [[ -z "${1:-}" || "$t" == *"$1"* ]] || continue
    T="$(mktemp -d "$ROOT_TMP/gitworkshop-test.XXXXXXXX")"
    export GIT_CONFIG_GLOBAL="$T/gitconfig" GIT_CONFIG_NOSYSTEM=1
    unset GITWORKSHOP_REAL_DUMP GITWORKSHOP_REAL_POSTMAN GITWORKSHOP_LEAVE_OUT
    git config --global init.defaultBranch main
    git config --global user.name tester
    git config --global user.email tester@example.invalid
    if ! declare -F setup_test >/dev/null || setup_test >"$T/why" 2>&1; then
      if "$t" >"$T/why" 2>&1; then
        PASS=$((PASS + 1)); echo "PASS $t"
      else
        FAIL=$((FAIL + 1)); echo "FAIL $t"; cat "$T/why"
      fi
    else
      FAIL=$((FAIL + 1)); echo "FAIL $t (setup)"; cat "$T/why"
    fi
    rm -rf -- "$T"
  done
  echo "$PASS passed, $FAIL failed"
  [[ "$FAIL" == 0 ]]
}
