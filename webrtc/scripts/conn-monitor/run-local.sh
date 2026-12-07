#!/usr/bin/env bash
#
# Starts the whole app locally, like `npm run dev`, with the backend's log feeding the call
# monitor, so a test call can be watched at http://127.0.0.1:4646. All that is left is to start
# a session and join it from two or three browser windows. Ctrl-C stops everything it started.
#
# Usage (from webrtc/):  npm run conn-monitor:local
#
# The other servers' output goes to a file (its path is printed) so this terminal stays readable;
# the backend's output is copied to a second file, for checking a line the monitor did not show.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

PORT="${PORT:-4646}"
APP_PORTS=(1234 5173 6969 8084 9000)

busy=()
for p in "${APP_PORTS[@]}" "$PORT"; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; then busy+=("$p"); fi
done
if ((${#busy[@]})); then
  echo "conn-monitor: port(s) already in use: ${busy[*]}." >&2
  echo "  Stop the other run first; npm run kill-ports frees the app's ports (set PORT for the monitor's own)." >&2
  exit 1
fi

BACKEND_LOG="$(mktemp -t conn-monitor-backend.XXXXXX)"
OTHERS_LOG="$(mktemp -t conn-monitor-servers.XXXXXX)"

# Everything started below shares this script's process group, so one signal stops it all.
cleanup() {
  trap - EXIT INT TERM
  echo >&2
  echo "conn-monitor: stopping. Logs kept: $BACKEND_LOG (backend), $OTHERS_LOG (other servers)" >&2
  kill 0 2>/dev/null || true
}
trap cleanup EXIT INT TERM

echo "conn-monitor: starting the frontend, Yjs, PeerJS and paywall (output: $OTHERS_LOG)" >&2
npx concurrently "npm run frontend" "npm run yjs" "npm run peerjs" "npm run paywall" >"$OTHERS_LOG" 2>&1 &

echo "conn-monitor: starting the backend; the first build can take a few minutes (output: $BACKEND_LOG)" >&2
npm run backend 2>&1 | tee "$BACKEND_LOG" | PORT="$PORT" node scripts/conn-monitor/conn-monitor.mjs &

for _ in $(seq 1 50); do
  (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && break
  sleep 0.2
done
if [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]] && command -v xdg-open >/dev/null; then
  xdg-open "http://127.0.0.1:$PORT" >/dev/null 2>&1 || true
fi

# Waits for a server's own "ready" line in its log; a compile error or ten minutes ends the wait.
wait_ready() {
  local name="$1" file="$2" ready="$3" failed="$4"
  for _ in $(seq 1 1200); do
    if grep -qaE "$ready" "$file"; then return 0; fi
    if grep -qaE "$failed" "$file"; then
      echo "conn-monitor: $name failed to start; see $file" >&2
      return 1
    fi
    sleep 0.5
  done
  echo "conn-monitor: $name not ready after 10 minutes; see $file" >&2
  return 1
}

# In the background so Ctrl-C stays responsive while the backend builds.
{
  if wait_ready "frontend" "$OTHERS_LOG" 'ready in' 'EADDRINUSE|Error: listen'; then
    url="$(grep -a 'Local:' "$OTHERS_LOG" | grep -aoE 'https?://localhost:[0-9]+' | head -1)"
    echo "conn-monitor: frontend ready (${url:-port 5173})" >&2
  fi
  if wait_ready "backend" "$BACKEND_LOG" 'listening on' 'error: could not compile|error\[E[0-9]+\]|panicked at'; then
    echo "conn-monitor: backend ready (port 6969)" >&2
    cat >&2 <<EOF

conn-monitor: ready to test.
  1. Open the app${url:+ at $url}, start a session, and join it from 2-3 browser
     windows signed in as different accounts (a private window for the second one).
  2. Watch the call at http://127.0.0.1:$PORT
  Ctrl-C here stops everything.

EOF
  fi
} &

echo "conn-monitor: waiting for the frontend and backend (the first backend build can take a few minutes)" >&2
wait
