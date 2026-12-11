#!/usr/bin/env bash
#
# Offline tests for update.sh. docker is a fake on PATH: `docker run --rm <registry>/setup:<tag>`
# prints a bundle the test built (the "new release"), whose deploy-roll.sh is a stub logging to
# $T/calls. The server folder is a temporary copy holding the "old release". Nothing reaches a
# registry or a database.
#
# Usage:
#   bash webrtc/scripts/standard-setup/tests/update.test.sh [name-filter]

set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SETUP="$HERE/.."
ROOT_TMP="${TMPDIR:-/tmp}"
REG=registry.example.invalid/p/public
PASS=0
FAIL=0

fail() { echo "    $*"; return 1; }
calls() { cat "$T/calls" 2>/dev/null; }
called() { calls | grep -q -- "$1"; }
envv() { (MIL_ROOT="$T/srv" && source "$SETUP/lib.sh" && env_get "$1"); }

make_fakes() {
  mkdir -p "$T/bin"
  cat >"$T/bin/docker" <<'EOF'
#!/usr/bin/env bash
echo "docker $*" >>"$T/calls"
case " $* " in
  *" pull "*) exit "${FAKE_PULL_EXIT:-0}" ;;
  *" run --rm "*"/setup:"*) cat "$T/new.tgz"; exit 0 ;;
esac
exit 0
EOF
  printf '#!/usr/bin/env bash\necho "${FAKE_UID:-0}"\n' >"$T/bin/id"
  printf '#!/usr/bin/env bash\necho "systemctl $*" >>"$T/calls"\n' >"$T/bin/systemctl"
  chmod +x "$T/bin/"*
}

# $1: the release a folder holds; $2: the folder.
lay_out_release() {
  mkdir -p "$2/scripts/standard-setup/systemd"
  cp "$SETUP"/update.sh "$SETUP"/lib.sh "$SETUP"/settings.list "$2/scripts/standard-setup/"
  cp "$SETUP"/systemd/* "$2/scripts/standard-setup/systemd/"
  printf 'echo "deploy-roll %s $*" >>"$T/calls"\nexit "${FAKE_ROLL_EXIT:-0}"\n' "$1" >"$2/scripts/deploy-roll.sh"
  echo "compose of $1" >"$2/docker-compose.deploy.yaml"
  echo "$1" >"$2/VERSION"
  echo "$REG" >"$2/REGISTRY"
}

# The running server: v1.2.0, with every setting today's list asks for.
make_server_dir() {
  lay_out_release v1.2.0 "$T/srv"
  local key
  {
    for key in $(MIL_ROOT="$T/srv" bash -c "source '$SETUP/lib.sh'; settings_of_kind generate"); do echo "$key=$(printf 'a%.0s' {1..64})"; done
    for key in $(MIL_ROOT="$T/srv" bash -c "source '$SETUP/lib.sh'; settings_of_kind derive; settings_of_kind ask"); do echo "$key=x"; done
  } >"$T/srv/.env.deploy"
  sed -i "s#^AR_HOST=.*#AR_HOST=$REG#" "$T/srv/.env.deploy"
  chmod 600 "$T/srv/.env.deploy"
  echo v1.2.0 >"$T/srv/.deployed-tag"
}

# $1: the new release; $2: extra settings.list lines it brings.
make_new_release() {
  lay_out_release "$1" "$T/new"
  [[ -z "${2:-}" ]] || printf '%s\n' "$2" >>"$T/new/scripts/standard-setup/settings.list"
  tar czf "$T/new.tgz" -C "$T/new" .
}

run_update() {
  OUT=$(env PATH="$T/bin:$PATH" T="$T" MIL_SYSTEMD_DIR="$T/systemd" "${ENVS[@]}" bash "$T/srv/scripts/standard-setup/update.sh" "$@" 2>&1)
  STATUS=$?
}

test_an_update_swaps_the_files_and_rolls_to_the_new_version() {
  make_new_release v1.3.0
  local before
  before=$(sha256sum <"$T/srv/.env.deploy")
  run_update 1.3.0
  [[ $STATUS -eq 0 ]] || fail "expected success, got $STATUS: $OUT" || return 1
  called "pull .*$REG/setup:v1.3.0" || fail "did not pull setup:v1.3.0: $(calls)" || return 1
  called '^deploy-roll v1.3.0 v1.3.0 v1.3.0$' || fail "the new deploy-roll was not run with v1.3.0: $(calls)" || return 1
  [[ "$(cat "$T/srv/docker-compose.deploy.yaml")" == "compose of v1.3.0" ]] || fail "compose file not replaced" || return 1
  [[ "$(cat "$T/srv/.previous-bundle/docker-compose.deploy.yaml")" == "compose of v1.2.0" ]] || fail "old files not kept" || return 1
  [[ "$(sha256sum <"$T/srv/.env.deploy")" == "$before" ]] || fail ".env.deploy changed" || return 1
  called '^systemctl enable --now moreinlaw-backup.timer$' || fail "backup timer not refreshed"
}

test_without_a_version_it_takes_the_latest_release() {
  make_new_release v1.4.0
  run_update
  [[ $STATUS -eq 0 ]] || fail "expected success, got $STATUS: $OUT" || return 1
  called "pull .*$REG/setup:latest" || fail "did not pull setup:latest: $(calls)" || return 1
  called '^deploy-roll v1.4.0 v1.4.0 v1.4.0$' || fail "did not roll to the version inside latest: $(calls)"
}

test_a_new_secret_is_made_and_the_host_told_to_resave() {
  make_new_release v1.3.0 "NEW_FEATURE_KEY|generate|a new secret"
  run_update 1.3.0
  [[ $STATUS -eq 0 ]] || fail "expected success, got $STATUS: $OUT" || return 1
  [[ "$(envv NEW_FEATURE_KEY)" =~ ^[0-9a-f]{64}$ ]] || fail "NEW_FEATURE_KEY not generated" || return 1
  grep -q 'NEW_FEATURE_KEY' <<<"$OUT" || fail "the Host was not told" || return 1
  grep -qi 'copy' <<<"$OUT" || fail "no reminder to save a new copy" || return 1
  [[ "$(stat -c %a "$T/srv/.env.deploy")" == 600 ]] || fail "env mode changed"
}

test_a_new_setting_to_answer_stops_the_update_before_anything_changes() {
  make_new_release v1.3.0 "NEW_ASKED_SETTING|ask|the firm's tax number"
  local before
  before=$(sha256sum <"$T/srv/.env.deploy")
  run_update 1.3.0
  [[ $STATUS -ne 0 ]] || fail "updated without the new setting" || return 1
  grep -q "NEW_ASKED_SETTING" <<<"$OUT" && grep -q "tax number" <<<"$OUT" || fail "did not name it and say what it is: $OUT" || return 1
  ! called '^deploy-roll' || fail "rolled anyway" || return 1
  [[ "$(cat "$T/srv/docker-compose.deploy.yaml")" == "compose of v1.2.0" ]] || fail "files were swapped" || return 1
  [[ "$(sha256sum <"$T/srv/.env.deploy")" == "$before" ]] || fail ".env.deploy changed"
}

test_a_failed_roll_puts_the_old_files_back() {
  make_new_release v1.3.0
  ENVS=(FAKE_ROLL_EXIT=1)
  run_update 1.3.0
  [[ $STATUS -ne 0 ]] || fail "reported success after a failed roll" || return 1
  [[ "$(cat "$T/srv/docker-compose.deploy.yaml")" == "compose of v1.2.0" ]] || fail "old files not restored" || return 1
  [[ "$(cat "$T/srv/VERSION")" == v1.2.0 ]] || fail "VERSION not restored"
}

test_a_release_that_cannot_be_downloaded_changes_nothing() {
  make_new_release v1.3.0
  ENVS=(FAKE_PULL_EXIT=1)
  run_update 1.3.0
  [[ $STATUS -ne 0 ]] || fail "went on without the release" || return 1
  grep -q 'v1.3.0' <<<"$OUT" || fail "$OUT" || return 1
  grep -qi 'private' <<<"$OUT" && grep -qi 'sign' <<<"$OUT" || fail "no hint about private registry sign-in: $OUT" || return 1
  ! called '^deploy-roll' || fail "rolled"
}

test_refuses_a_version_that_is_not_one() {
  make_new_release v1.3.0
  run_update "1.3; rm -rf /"
  [[ $STATUS -ne 0 ]] || fail "accepted a bad version" || return 1
  ! called 'pull' || fail "pulled"
}

test_refuses_without_root_or_an_installed_server() {
  make_new_release v1.3.0
  ENVS=(FAKE_UID=1000)
  run_update 1.3.0
  [[ $STATUS -ne 0 ]] || fail "ran without root" || return 1
  ENVS=()
  rm -f "$T/srv/.env.deploy"
  run_update 1.3.0
  [[ $STATUS -ne 0 ]] || fail "ran with no .env.deploy" || return 1
  grep -q install.sh <<<"$OUT" || fail "$OUT"
}

run_test() {
  local name="$1"
  [[ -z "${FILTER:-}" || "$name" == *"$FILTER"* ]] || return 0
  T="$(mktemp -d "$ROOT_TMP/update-test.XXXXXXXX")"
  export T
  ENVS=()
  make_fakes
  make_server_dir
  if "$name"; then
    echo "ok   $name"
    PASS=$((PASS + 1))
  else
    echo "FAIL $name"
    FAIL=$((FAIL + 1))
  fi
  rm -rf -- "$T"
}

FILTER="${1:-}"
for name in $(declare -F | awk '{print $3}' | grep '^test_'); do run_test "$name"; done
echo "$PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
