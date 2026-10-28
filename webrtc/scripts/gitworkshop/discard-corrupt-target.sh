#!/usr/bin/env bash
#
# Runs in gitworkshop's CI right after a Rust job restores its cache: builds
# once with the given command and, if rustc finds the restored compiled files
# corrupt ("found invalid metadata files", E0786), deletes $CARGO_TARGET_DIR so
# the job's own build starts clean. Without it one bad cache entry fails every
# later run (2026-10-27, autodrafter-test's code-quality).
#
# It never fails the job over the build: any other error is left for the
# job's real build to report. It fails only when called wrongly.
#
# Usage:
#   CARGO_TARGET_DIR=/root/ad-target discard-corrupt-target.sh <build command...>

set -uo pipefail

PROG="discard-corrupt-target"
[[ $# -gt 0 ]] || { echo "$PROG: usage: discard-corrupt-target.sh <build command...>" >&2; exit 2; }
target="${CARGO_TARGET_DIR:-}"
# What it deletes: only ever an absolute folder below /, never the checkout.
[[ "$target" == /?* && "$target" != //* ]] ||
  { echo "$PROG: CARGO_TARGET_DIR must be an absolute folder, got '$target'" >&2; exit 2; }

log="$(mktemp)"
trap 'rm -f -- "$log"' EXIT
"$@" 2>&1 | tee "$log"
status=${PIPESTATUS[0]}

if [[ $status -ne 0 ]] && grep -qE 'error\[E0786\]|found invalid metadata files' "$log"; then
  echo "$PROG: the restored $target is corrupt; deleting it so this run builds from scratch" >&2
  rm -rf -- "$target"
elif [[ $status -ne 0 ]]; then
  echo "$PROG: the build failed for another reason (exit $status); the job's own build reports it" >&2
fi
exit 0
