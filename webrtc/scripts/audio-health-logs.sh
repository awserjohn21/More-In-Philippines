#!/usr/bin/env bash
#
# Shows the sound reports a video call writes to the server log, so a cut-out can be traced
# while the call is still running or afterwards. Read-only: it never changes anything on the
# server. Line format and how to read it: webrtc/docs/video/audio-health-logs.md.
#
# Usage:
#   audio-health-logs.sh live   [--room ID] [--server prod|test]          during a call (~1 s behind)
#   audio-health-logs.sh call   ROOM_ID [--since 3h] [--server prod|test] [--from-vm]   after a call
#   audio-health-logs.sh format [--room ID]                               filter stdin (local backend)
#
# The room ID is the `room` value in the call's address bar. `live` reads the backend
# container directly over IAP, so it works even when the VM's Ops Agent is not shipping logs;
# `call` reads GCP Cloud Logging, which outlives the container's 30 MB of local log files.
#
# Settings (the deploy scripts' names): PROD_VM_NAME (moreinlaw-prod), PROD_VM_ZONE
# (asia-southeast1-b), VM_NAME/VM_ZONE for --server test, GCP_PROJECT (else gcloud's default
# project), BACKEND_CONTAINER (dev6-backend-1).
set -euo pipefail

die() { echo "audio-health-logs: $*" >&2; exit 2; }

# Session-clock lines share the log with the reports, so the 26-minute warning lines up.
PATTERN='\[audio-health\]|\[conn\]|approaching time limit|time limit reached'

format() {
  local room="${1:-}"
  local red="" bold="" reset=""
  if [[ -t 1 ]]; then red=$'\e[31m'; bold=$'\e[1m'; reset=$'\e[0m'; fi
  # --line-buffered: during `live` each line must show the moment it arrives.
  grep --line-buffered -E "$PATTERN" | {
    # room=22 (our lines), room_id="22" (compact format), "room_id":"22" (LOG_FORMAT=json).
    if [[ -n "$room" ]]; then grep --line-buffered -E "room(_id)?\"?[=:] ?\"?${room}([^0-9A-Za-z_-]|$)"; else cat; fi
  } | while IFS= read -r line; do
    if [[ "$line" == *SUMMARY* ]]; then printf '%s%s%s\n' "$bold" "$line" "$reset"
    elif [[ "$line" == *WARN* ]]; then printf '%s%s%s\n' "$red" "$line" "$reset"
    else printf '%s\n' "$line"
    fi
  done
}

target() {
  case "$1" in
    prod) VM="${PROD_VM_NAME:-moreinlaw-prod}"; ZONE="${PROD_VM_ZONE:-asia-southeast1-b}" ;;
    test) VM="${VM_NAME:-autodrafter-video-test}"; ZONE="${VM_ZONE:-us-west1-b}" ;;
    *) die "--server must be prod or test, not '$1'" ;;
  esac
  PROJECT="${GCP_PROJECT:-$(gcloud config get-value project 2>/dev/null || true)}"
  [[ -n "$PROJECT" ]] || die "no GCP project: set GCP_PROJECT or run 'gcloud config set project <id>'"
  CONTAINER="${BACKEND_CONTAINER:-dev6-backend-1}"
}

# Tries plain docker, then passwordless sudo; says which permission is missing if neither works.
remote_logs() {
  local args="$1"
  local cmd="docker logs $args $CONTAINER 2>&1 || sudo -n docker logs $args $CONTAINER 2>&1 || { echo 'audio-health-logs: cannot read $CONTAINER: this account needs the docker group or passwordless sudo on the VM' >&2; exit 3; }"
  gcloud compute ssh "$VM" --project="$PROJECT" --zone="$ZONE" --tunnel-through-iap --quiet -- "$cmd"
}

cmd="${1:-}"
[[ -n "$cmd" ]] || die "usage: $0 live|call|format (see the header of this script)"
shift

ROOM=""; SERVER="prod"; SINCE="3h"; FROM_VM=0
if [[ "$cmd" == "call" ]]; then
  [[ $# -gt 0 && "$1" != --* ]] || die "call needs a room id: $0 call ROOM_ID"
  ROOM="$1"; shift
fi
while [[ $# -gt 0 ]]; do
  case "$1" in
    --room) ROOM="${2:?--room needs a value}"; shift 2 ;;
    --server) SERVER="${2:?--server needs prod or test}"; shift 2 ;;
    --since) SINCE="${2:?--since needs a duration like 3h}"; shift 2 ;;
    --from-vm) FROM_VM=1; shift ;;
    *) die "unknown option '$1'" ;;
  esac
done
[[ -z "$ROOM" || "$ROOM" =~ ^[A-Za-z0-9_-]+$ ]] || die "room id must be letters, digits, - or _"
[[ "$SINCE" =~ ^[0-9]+[smhd]$ ]] || die "--since must look like 30m, 3h or 2d"

case "$cmd" in
  format)
    format "$ROOM"
    ;;
  live)
    target "$SERVER"
    echo "audio-health-logs: following $CONTAINER on $VM${ROOM:+ for room $ROOM} (Ctrl-C to stop)" >&2
    remote_logs "-f --since 2m" | format "$ROOM"
    ;;
  call)
    target "$SERVER"
    if [[ "$FROM_VM" == 1 ]]; then
      remote_logs "--since $SINCE" | format "$ROOM"
      exit 0
    fi
    # Room is filtered locally by format: the session-clock lines spell it room_id, not room=.
    filter="resource.type=\"gce_instance\" AND (jsonPayload.message:\"[audio-health]\" OR jsonPayload.message:\"[conn]\" OR jsonPayload.message:\"time limit\")"
    out="$(gcloud logging read "$filter" --project="$PROJECT" --freshness="$SINCE" --order=asc \
      --format='value(jsonPayload.message)' 2>&1)" || die "gcloud logging read failed: $out"
    if [[ -z "$out" ]]; then
      echo "audio-health-logs: nothing in Cloud Logging for room $ROOM in the last $SINCE." >&2
      echo "  Is the Ops Agent shipping $VM's logs? Try: $0 call $ROOM --from-vm --since $SINCE" >&2
      exit 1
    fi
    printf '%s\n' "$out" | format "$ROOM"
    ;;
  *)
    die "unknown command '$cmd': use live, call or format"
    ;;
esac
