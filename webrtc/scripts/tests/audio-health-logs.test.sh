#!/usr/bin/env bash
#
# Offline tests for audio-health-logs.sh. gcloud is a fake on PATH that logs every call to
# $T/calls and prints canned log lines, so nothing reaches Google Cloud or a VM.
#
# Usage:
#   bash webrtc/scripts/tests/audio-health-logs.test.sh [name-filter]

set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../audio-health-logs.sh"
PASS=0
FAIL=0

fail() { echo "    $*"; return 1; }
calls() { cat "$T/calls" 2>/dev/null; }
called() { calls | grep -q -- "$1"; }

SAMPLE=$'2026-11-23T08:00:01Z  INFO [audio-health] t=12m00s room=22 side=client peer=9c1e77ab mic=ok hearing=ok\n2026-11-23T08:00:02Z  WARN [audio-health] t=26m10s room=22 side=lawyer peer=1a2b3c4d mic=cut hearing=ok\n2026-11-23T08:00:03Z  INFO [audio-health] t=1m00s room=220 side=client peer=x mic=ok\n2026-11-23T08:00:04Z  INFO room_id="22" [session] approaching time limit\n2026-11-23T08:00:05Z  INFO [ws] received text message\n2026-11-23T08:00:06Z  INFO [audio-health] SUMMARY room=22 side=lawyer peer=1a2b3c4d'

make_fakes() {
  mkdir -p "$T/bin"
  cat >"$T/bin/gcloud" <<'EOF'
#!/usr/bin/env bash
echo "gcloud $*" >>"$T/calls"
case "$1 $2" in
  "config get-value") echo "${FAKE_DEFAULT_PROJECT:-}" ;;
  "compute ssh") printf '%s\n' "$FAKE_LINES" ;;
  "logging read") [[ -n "${FAKE_EMPTY:-}" ]] || printf '%s\n' "$FAKE_LINES" ;;
esac
exit 0
EOF
  chmod +x "$T/bin/gcloud"
}

run() {
  T="$(mktemp -d)"
  export T PATH="$T/bin:$PATH" FAKE_LINES="$SAMPLE" GCP_PROJECT="proj-test"
  unset PROD_VM_NAME PROD_VM_ZONE VM_NAME VM_ZONE FAKE_EMPTY FAKE_DEFAULT_PROJECT
  make_fakes
}

t_format_keeps_audio_and_session_clock_lines_drops_the_rest() {
  local out; out="$(printf '%s\n' "$SAMPLE" | bash "$SCRIPT" format)"
  [[ "$(wc -l <<<"$out")" -eq 5 ]] || fail "expected 5 lines, got: $out"
  ! grep -q "received text message" <<<"$out" || fail "kept an unrelated line"
}

t_format_room_filter_keeps_only_that_room() {
  local out; out="$(printf '%s\n' "$SAMPLE" | bash "$SCRIPT" format --room 22)"
  ! grep -q "room=220" <<<"$out" || fail "room 220 leaked into room 22"
  grep -q 'room_id="22"' <<<"$out" || fail "dropped the session-clock line"
  [[ "$(wc -l <<<"$out")" -eq 4 ]] || fail "expected 4 lines, got: $out"
}

t_format_colours_warn_and_summary_only_on_a_tty() {
  local out; out="$(printf '%s\n' "$SAMPLE" | bash "$SCRIPT" format)"
  ! grep -q $'\e\[' <<<"$out" || fail "colour codes written to a pipe"
  command -v script >/dev/null || return 0
  out="$(printf '%s\n' "$SAMPLE" | script -qc "bash $SCRIPT format" /dev/null)"
  grep -q $'\e\[31m.*mic=cut' <<<"$out" || fail "WARN line not red on a tty"
  grep -q $'\e\[1m.*SUMMARY' <<<"$out" || fail "SUMMARY line not bold on a tty"
}

t_live_defaults_to_moreinlaw_prod_asia_southeast1_b_over_iap() {
  bash "$SCRIPT" live >/dev/null 2>&1
  called "gcloud compute ssh moreinlaw-prod --project=proj-test --zone=asia-southeast1-b --tunnel-through-iap" || fail "$(calls)"
  called "docker logs -f --since 2m dev6-backend-1" || fail "$(calls)"
}

t_live_honours_PROD_VM_NAME_and_PROD_VM_ZONE() {
  PROD_VM_NAME=other-vm PROD_VM_ZONE=europe-west1-b bash "$SCRIPT" live >/dev/null 2>&1
  called "compute ssh other-vm .*--zone=europe-west1-b" || fail "$(calls)"
}

t_live_server_test_uses_VM_NAME_and_VM_ZONE() {
  VM_NAME=test-vm VM_ZONE=us-west1-b bash "$SCRIPT" live --server test >/dev/null 2>&1
  called "compute ssh test-vm .*--zone=us-west1-b" || fail "$(calls)"
  ! called "moreinlaw-prod" || fail "reached production: $(calls)"
}

t_call_reads_cloud_logging_for_the_room_oldest_first() {
  local out; out="$(bash "$SCRIPT" call 22 --since 2h 2>&1)"
  called "gcloud logging read .*\[audio-health\]" || fail "$(calls)"
  called "--freshness=2h" || fail "$(calls)"
  called "--order=asc" || fail "$(calls)"
  grep -q "mic=cut" <<<"$out" || fail "no lines shown: $out"
  ! grep -q "room=220" <<<"$out" || fail "other room shown"
}

t_call_with_no_results_says_so_and_names_from_vm() {
  local out code
  out="$(FAKE_EMPTY=1 bash "$SCRIPT" call 22 2>&1)"; code=$?
  [[ $code -eq 1 ]] || fail "exit $code"
  grep -q -- "--from-vm" <<<"$out" || fail "did not suggest --from-vm: $out"
}

t_fails_clearly_without_any_project() {
  local out code
  out="$(GCP_PROJECT= bash "$SCRIPT" live 2>&1)"; code=$?
  [[ $code -eq 2 ]] || fail "exit $code"
  grep -q "no GCP project" <<<"$out" || fail "$out"
  ! called "compute ssh" || fail "tried to connect anyway"
}

t_rejects_a_room_id_with_shell_characters() {
  local code
  bash "$SCRIPT" call '22;rm' >/dev/null 2>&1; code=$?
  [[ $code -eq 2 ]] || fail "exit $code"
  ! called "logging read" || fail "ran a query with it"
}

for t in $(declare -F | awk '{print $3}' | grep '^t_' | grep -- "${1:-}"); do
  run
  if out="$($t 2>&1)"; then
    PASS=$((PASS + 1)); echo "ok   ${t#t_}"
  else
    FAIL=$((FAIL + 1)); echo "FAIL ${t#t_}"; echo "$out"
  fi
  rm -rf "$T"
done
echo "$PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
