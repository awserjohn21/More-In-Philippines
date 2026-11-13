#!/usr/bin/env bash
# The checks CLAUDE.md asks for before a push, in one command: typecheck, lint,
# the Rust unit tests, the migration check (needs Docker) and the private-names check. Every step runs even after one fails, and a
# PASS/FAIL summary comes last. pr.sh push runs this before it sends anything.
#
# Usage: webrtc/scripts/gitworkshop/check.sh
#
# `tsc -b`, not `tsc --noEmit`: the root tsconfig.json has only project
# references, so --noEmit checks an empty program and passes whatever is broken.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WEBRTC="$(cd "$HERE/../.." && pwd)"
SUMMARY=()
FAILED=0

step() {
  local name="$1"; shift
  echo "== $name"
  if "$@"; then SUMMARY+=("PASS $name"); else SUMMARY+=("FAIL $name"); FAILED=1; fi
}
in_dir() { local dir="$1"; shift; (cd "$dir" && "$@"); }
# HEAD, not the working tree: pr.sh pushes commits, and an uncommitted fix would hide a broken migration.
migrations() {
  docker info >/dev/null 2>&1 || { echo "Docker is not running: start it, then rerun" >&2; return 1; }
  bash "$WEBRTC/scripts/check-migrations.sh" origin/main HEAD
}

step tsc in_dir "$WEBRTC" npx tsc -b
step lint in_dir "$WEBRTC" npm run lint
step "cargo test" in_dir "$WEBRTC/src-rust" env SQLX_OFFLINE=true cargo test --workspace --lib --bins
step migrations migrations
# Passes as "skipped" for anyone without the private names file: the list itself must never be
# committed, so only its holders can check against it.
step "private names" python3 "$WEBRTC/scripts/gitworkshop/private_names.py" check "$WEBRTC/.."

echo "summary"
printf '%s\n' "${SUMMARY[@]}"
exit "$FAILED"
