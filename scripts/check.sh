#!/usr/bin/env bash
# SI Software Factory: 0-token local verification gate for MoreInLaw-Online (npm).
# Usage:
#   ./scripts/check.sh          # full local gate (tsc -b, eslint, jest, verify:mls, rust tests, ci parity, diff hygiene)
#   ./scripts/check.sh --quick  # fast frontend + diff hygiene gate (skips cargo test)

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

QUICK=0
if [[ "${1:-}" == "--quick" ]]; then
  QUICK=1
fi

if [[ ! -d webrtc/node_modules ]]; then
  echo "ERROR: webrtc/node_modules is missing. Run (cd webrtc && npm ci) first." >&2
  exit 1
fi

echo "==> [1/6] TypeScript project build check (tsc -b)"
(cd webrtc && npx tsc -b --noEmit)

echo "==> [2/6] ESLint"
(cd webrtc && npm run lint)

echo "==> [3/6] Jest unit tests"
(cd webrtc && npm test -- --watchAll=false)

echo "==> [4/6] MLS WASM verification"
if [[ -f webrtc/mls-wasm/verify-wasm.mjs ]]; then
  (cd webrtc && npm run verify:mls)
fi

if [[ "$QUICK" -eq 0 ]]; then
  echo "==> [5/6] Rust backend workspace tests"
  (cd webrtc/src-rust && cargo test --workspace --lib --bins)
else
  echo "==> [5/6] Skipping Rust workspace tests (--quick)"
fi

echo "==> [6/6] CI workflow parity & diff hygiene (0-token anti-slop)"
if [[ -f webrtc/scripts/gitworkshop/test_ci_workflows.py ]]; then
  python3 webrtc/scripts/gitworkshop/test_ci_workflows.py
fi

if git diff --cached --name-only | grep -qE '(^HANDOFF\.md$|^\.claude/worktrees/)'; then
  echo "ERROR: Do not stage HANDOFF.md or .claude/worktrees/." >&2
  exit 1
fi

if git diff --unified=0 HEAD -- . ':!*test*' ':!*spec*' | grep -E '^\+' | grep -qE 'nsec1[0-9a-z]{50,}'; then
  echo "ERROR: Possible nsec private key found in diff." >&2
  exit 1
fi

if git rev-parse --abbrev-ref '@{u}' >/dev/null 2>&1; then
  if git log '@{u}..HEAD' --format=%B | grep -qiE '(^Co-Authored-By:|Generated with Claude|Generated with Gemini|Generated with Codex)'; then
    echo "ERROR: AI attribution trailer found in unpushed commit message." >&2
    exit 1
  fi
fi

if git diff --unified=0 HEAD -- '*.md' 'webrtc/src/**' | grep -E '^\+' | grep -q $'\xe2\x80\x94'; then
  echo "ERROR: Em dash found in added lines. Replace with a hyphen, colon, or comma." >&2
  exit 1
fi

echo "OK: All SI Software Factory checks passed."
