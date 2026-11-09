#!/usr/bin/env bash
#
# Cancels the CI runs a maintainer stopped with the deploy monitor's Cancel or
# Cancel all button. The monitor has checked the maintainer's signature and
# written a request file; deploymon-ci.path starts this, as autodeploy (in the
# docker group), whenever one lands. The pull request then shows a failed run:
# ngit-ci has no cancelled state.
#
# ngit-ci has no cancel command either, so this stops the run's act process
# inside the coordinator with SIGINT, as was done by hand on 2026-11-06. The
# coordinator then records the run as ended and starts the next queued one;
# a restart would have dropped the whole queue instead. A run is matched by
# its own work folder in act's command line, and nothing is stopped unless
# exactly one act process matches.
#
# Usage:
#   webrtc/scripts/deploy/ci-cancel.sh
#
# Settings: DEPLOYMON_SPOOL (default /var/lib/deploymon/requests),
# CI_COORDINATOR_CONTAINER (default ngit-ci-coordinator-1), DOCKER.

set -euo pipefail

PROG="$(basename "$0" .sh)"
SPOOL="${DEPLOYMON_SPOOL:-/var/lib/deploymon/requests}/ci"
CONTAINER="${CI_COORDINATOR_CONTAINER:-ngit-ci-coordinator-1}"
DOCKER="${DOCKER:-docker}"

# Run inside the coordinator, which has no pgrep. $1 is the run id.
# shellcheck disable=SC2016
FIND_ACT='for p in "${PROC:-/proc}"/[0-9]*; do
  c=$(tr "\0" " " <"$p/cmdline" 2>/dev/null) || continue
  case "$c" in "/usr/local/bin/act "*"/data/work/$1/"*) echo "${p##*/}" ;; esac
done'

cancel_run() {
  local run="$1" name="$2" pids
  pids=$("$DOCKER" exec "$CONTAINER" sh -c "$FIND_ACT" sh "$run") ||
    { echo "$PROG: could not look inside $CONTAINER for CI run ${run:0:8}"; return 1; }
  pids=$(grep -E '^[0-9]+$' <<<"$pids" || true)
  case $(grep -c . <<<"$pids") in
    # Also before act starts: a run spends minutes cloning first. The monitor sends
    # the cancel again once act's log appears.
    0) echo "$PROG: no running act for CI run ${run:0:8}; it ended, or its jobs have not started" ;;
    # Through sh: the coordinator has no kill binary, only the shell's builtin
    # ("executable file not found" on 2026-11-06, when the run went on).
    1) if "$DOCKER" exec "$CONTAINER" sh -c 'kill -INT "$1"' sh "$pids"; then
         echo "==> cancelled CI run ${run:0:8} for $name (act pid $pids)"
       else
         echo "$PROG: could not stop act (pid $pids) for CI run ${run:0:8}"
         return 1
       fi ;;
    *) echo "$PROG: $(grep -c . <<<"$pids") act processes name CI run ${run:0:8}; stopped none" ;;
  esac
}

status=0
for req in "$SPOOL"/*.json; do
  [[ -e "$req" ]] || continue
  body=$(cat -- "$req" 2>/dev/null || true)
  # Removed before acting: a request that fails must not keep the path unit firing.
  rm -f -- "$req"
  if ! jq -e '.action == "cancel" and (.runs | type == "array")' >/dev/null 2>&1 <<<"$body"; then
    echo "$PROG: ignored ${req##*/}, which is not a cancel request"
    continue
  fi
  # The name goes into the journal, which the monitor reads back line by line.
  name=$(jq -r '.name // "someone"' <<<"$body" | tr -cd '[:alnum:] ._@-' | cut -c1-40)
  while read -r run; do
    if [[ "$run" =~ ^[0-9a-f]{64}$ ]]; then
      cancel_run "$run" "${name:-someone}" || status=1
    else
      echo "$PROG: ignored a malformed run id in ${req##*/}"
    fi
  done < <(jq -r '.runs[] | strings' <<<"$body")
done
exit "$status"
