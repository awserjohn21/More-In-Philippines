#!/usr/bin/env bash
# One command for the video-call network lab: starts the dev servers in lab mode, starts the lab,
# runs the tests, stops everything it started, then opens the report. See docs/testing/netlab.md.
#
#   bash e2e/netlab/run.sh                      every test, relay also on 443 through Caddy
#   bash e2e/netlab/run.sh --no-turn-tls        Caddy without the relay rule (443-only guest fails)
#   bash e2e/netlab/run.sh --grep mixed         any other option goes to Playwright
#   --no-build   reuse the last app build      --keep      leave the lab running afterwards
#   --no-report  do not open the report at the end
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
WEBRTC="$(cd "$HERE/../.." && pwd)"
cd "$WEBRTC"

UP_ARGS=()
PW_ARGS=()
KEEP=0
REPORT=1
for arg in "$@"; do
	case "$arg" in
	--no-turn-tls | --no-build) UP_ARGS+=("$arg") ;;
	--keep) KEEP=1 ;;
	--no-report) REPORT=0 ;;
	*) PW_ARGS+=("$arg") ;;
	esac
done

# The lab needs the dev servers in a different mode; two copies cannot share these ports.
busy=$(ss -ltnH 2>/dev/null | awk '{print $4}' | grep -E ':(6969|9000|1234)$' || true)
if [ -n "$busy" ]; then
	echo "Your normal 'npm run dev' is still running (ports: $(echo "$busy" | sed 's/.*://' | tr '\n' ' '))." >&2
	echo "Stop it with Ctrl+C in its terminal, then run this again. Start it normally afterwards." >&2
	exit 1
fi

DEV_PID=""
cleanup() {
	if [ -n "$DEV_PID" ]; then
		echo "Stopping the lab-mode dev servers..."
		kill -- "-$DEV_PID" 2>/dev/null || true
		wait "$DEV_PID" 2>/dev/null || true
	fi
	if [ "$KEEP" = 0 ]; then bash "$HERE/down.sh" >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT

bash "$HERE/up.sh" --no-preflight "${UP_ARGS[@]}" || exit 1

# Not in netlab-results/: Playwright empties that folder when the tests start.
LOG="$HERE/.logs/dev.log"
mkdir -p "$HERE/.logs"
echo "Starting the dev servers in lab mode (log: e2e/netlab/.logs/dev.log)..."
# Own process group, so cleanup stops every server `npm run dev` starts, not just npm.
setsid bash -c "source '$HERE/backend-env.sh' && exec npm run dev" > "$LOG" 2>&1 &
DEV_PID=$!

echo -n "Waiting for them to answer the lab (the backend may compile first)"
ready=0
for _ in $(seq 1 120); do
	if bash "$HERE/up.sh" --preflight-only >/dev/null 2>&1; then ready=1; break; fi
	if ! kill -0 "$DEV_PID" 2>/dev/null; then break; fi
	echo -n "."
	sleep 5
done
echo
if [ "$ready" = 0 ]; then
	echo "The dev servers never became reachable from the lab. Last lines of e2e/netlab/.logs/dev.log:" >&2
	tail -n 30 "$LOG" >&2
	exit 1
fi

npx playwright test -c playwright.netlab.config.ts "${PW_ARGS[@]}"
status=$?

trap - EXIT
cleanup

if [ "$REPORT" = 1 ]; then
	echo "Opening the report (Ctrl+C to close it)..."
	npx playwright show-report netlab-report
fi
exit "$status"
