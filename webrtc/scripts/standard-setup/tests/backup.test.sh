#!/usr/bin/env bash
#
# Offline tests for backup.sh. docker is a fake on PATH that plays pg_dump, pg_restore and the S3
# client, logging to $T/calls; the server folder is a temporary copy. Nothing reaches a database
# or a bucket.
#
# Usage:
#   bash webrtc/scripts/standard-setup/tests/backup.test.sh [name-filter]

set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SETUP="$HERE/.."
ROOT_TMP="${TMPDIR:-/tmp}"
PASS=0
FAIL=0

fail() { echo "    $*"; return 1; }
calls() { cat "$T/calls" 2>/dev/null; }
called() { calls | grep -q -- "$1"; }

# FAKE_DUMP_FAIL, FAKE_RESTORE_FAIL, FAKE_UPLOAD_FAIL: make that step fail.
make_fakes() {
  mkdir -p "$T/bin"
  cat >"$T/bin/docker" <<'EOF'
#!/usr/bin/env bash
args=" $* "
if [[ "$args" == *" amazon/aws-cli:"* ]]; then
  echo "aws-cli $*" >>"$T/calls"
  work=$(sed -E 's/.* -v ([^ ]+):\/work .*/\1/' <<<"$args")
  body=$(sed -E 's/.* --body \/work\/([^ ]+).*/\1/' <<<"$args")
  echo "upload $(sed -E 's/.*--bucket ([^ ]+) --key ([^ ]+).*/\1 \2/' <<<"$args") body=$( [[ -s "$work/$body" ]] && echo present || echo missing )" >>"$T/calls"
  [[ -z "${FAKE_UPLOAD_FAIL:-}" ]] || { echo "An error occurred (AccessDenied)" >&2; exit 254; }
  exit 0
fi
case "$args" in
  *" pg_dump "*) echo "pg_dump" >>"$T/calls"; [[ -z "${FAKE_DUMP_FAIL:-}" ]] || exit 1; echo "PGDMP-bytes"; exit 0 ;;
  *" pg_restore --list "*) echo "pg_restore" >>"$T/calls"; cat >/dev/null; [[ -z "${FAKE_RESTORE_FAIL:-}" ]] || exit 1; exit 0 ;;
esac
echo "docker $*" >>"$T/calls"
exit 0
EOF
  chmod +x "$T/bin/docker"
}

make_server_dir() {
  mkdir -p "$T/srv/scripts/standard-setup"
  cp "$SETUP"/backup.sh "$SETUP"/lib.sh "$SETUP"/settings.list "$T/srv/scripts/standard-setup/"
  printf '%s\n' BACKUP_BUCKET=firm-b-a1b2c3-backups STORAGE_ENDPOINT_URL=https://s3.example.invalid \
    STORAGE_REGION=auto STORAGE_ACCESS_KEY_ID=KEYID STORAGE_SECRET_ACCESS_KEY=SECRETKEY >"$T/srv/.env.deploy"
}

run_backup() {
  OUT=$(env PATH="$T/bin:$PATH" T="$T" "$@" bash "$T/srv/scripts/standard-setup/backup.sh" 2>&1)
  STATUS=$?
}

dumps() { find "$T/srv/backups/nightly" -maxdepth 1 -name 'moreinlaw-*.dump' 2>/dev/null; }

test_without_a_backup_bucket_it_says_so_and_does_nothing() {
  sed -i '/^BACKUP_BUCKET=/d' "$T/srv/.env.deploy"
  run_backup
  [[ $STATUS -eq 0 ]] || fail "expected a clean skip, got $STATUS: $OUT" || return 1
  grep -q BACKUP_BUCKET <<<"$OUT" || fail "no message: $OUT" || return 1
  [[ ! -s "$T/calls" ]] || fail "called docker: $(calls)"
}

test_a_good_night_uploads_the_checked_dump_under_its_month() {
  run_backup
  [[ $STATUS -eq 0 ]] || fail "expected success, got $STATUS: $OUT" || return 1
  [[ $(dumps | wc -l) -eq 1 ]] || fail "expected one dump on the server: $(dumps)" || return 1
  called '^pg_restore$' || fail "the dump was not checked" || return 1
  called "^upload firm-b-a1b2c3-backups nightly/$(date -u +%Y/%m)/moreinlaw-[0-9]\{8\}T[0-9]\{6\}Z\.dump body=present$" ||
    fail "upload wrong: $(calls | grep upload)"
}

test_a_failed_dump_leaves_no_finished_looking_file_and_uploads_nothing() {
  run_backup FAKE_DUMP_FAIL=1
  [[ $STATUS -ne 0 ]] || fail "reported success after a failed dump" || return 1
  [[ -z "$(dumps)" ]] || fail "a failed dump looks finished: $(dumps)" || return 1
  ! called '^upload' || fail "uploaded"
}

test_an_unreadable_dump_is_never_uploaded() {
  run_backup FAKE_RESTORE_FAIL=1
  [[ $STATUS -ne 0 ]] || fail "reported success for an unreadable dump" || return 1
  ! called '^upload' || fail "uploaded an unreadable dump"
}

test_a_failed_upload_fails_the_run() {
  run_backup FAKE_UPLOAD_FAIL=1
  [[ $STATUS -ne 0 ]] || fail "reported success after a failed upload"
}

test_keeps_the_last_seven_on_the_server() {
  mkdir -p "$T/srv/backups/nightly"
  local i
  for i in 1 2 3 4 5 6 7 8 9; do
    touch -d "2026-11-0$i" "$T/srv/backups/nightly/moreinlaw-2026110${i}T020000Z.dump"
  done
  run_backup
  [[ $STATUS -eq 0 ]] || fail "expected success, got $STATUS: $OUT" || return 1
  [[ $(dumps | wc -l) -eq 7 ]] || fail "expected 7 kept: $(dumps | wc -l)" || return 1
  [[ ! -e "$T/srv/backups/nightly/moreinlaw-20261101T020000Z.dump" ]] || fail "kept the oldest"
}

test_the_storage_secret_never_reaches_a_command_line() {
  run_backup
  called '^aws-cli ' || fail "the S3 client was never called" || return 1
  ! called SECRETKEY || fail "secret in argv"
}

run_test() {
  local name="$1"
  [[ -z "${FILTER:-}" || "$name" == *"$FILTER"* ]] || return 0
  T="$(mktemp -d "$ROOT_TMP/backup-test.XXXXXXXX")"
  export T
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
