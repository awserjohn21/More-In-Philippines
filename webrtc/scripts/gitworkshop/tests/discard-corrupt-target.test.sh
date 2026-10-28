#!/usr/bin/env bash
#
# Offline tests for discard-corrupt-target.sh. The build command is a stand-in
# that prints what rustc would and exits with cargo's status; the target
# folder is a temporary one.
#
# Usage:
#   bash webrtc/scripts/gitworkshop/tests/discard-corrupt-target.test.sh [name-filter]

set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

setup_test() {
  export CARGO_TARGET_DIR="$T/target"
  put "$CARGO_TARGET_DIR" debug/deps/libtower.rlib "compiled"
}

# A build that prints $1 and exits with $2.
build() { printf '%s\n' "$1" >"$T/says"; echo "exit $2" >>"$T/says"; }
run() { "$TOOLS/discard-corrupt-target.sh" bash -c 'head -n -1 "$1"; exit "$(tail -n 1 "$1" | cut -d" " -f2)"' _ "$T/says" >"$T/out" 2>&1; }

t_a_good_build_keeps_the_target() {
  build "Finished test profile" 0
  run || { fail "exit $?: $(cat "$T/out")"; return; }
  [[ -f "$CARGO_TARGET_DIR/debug/deps/libtower.rlib" ]] || fail "target deleted"
}

t_invalid_metadata_discards_the_target() {
  build 'error[E0786]: found invalid metadata files for crate `tower`' 101
  run || { fail "exit $?: $(cat "$T/out")"; return; }
  [[ ! -e "$CARGO_TARGET_DIR" ]] || fail "target kept"
  grep -q "corrupt" "$T/out" || fail "does not say why: $(cat "$T/out")"
}

t_another_failure_keeps_the_target_and_passes() {
  build 'error[E0308]: mismatched types' 101
  run || { fail "exit $?: $(cat "$T/out")"; return; }
  [[ -f "$CARGO_TARGET_DIR/debug/deps/libtower.rlib" ]] || fail "target deleted"
}

t_the_build_output_is_shown() {
  build 'warning: unused variable `x`' 0
  run || { fail "exit $?: $(cat "$T/out")"; return; }
  grep -q 'unused variable' "$T/out" || fail "output hidden: $(cat "$T/out")"
}

t_refuses_without_a_target_folder() {
  unset CARGO_TARGET_DIR
  build 'error[E0786]: found invalid metadata files' 101
  ! run || { fail "accepted"; return; }
  grep -q "CARGO_TARGET_DIR" "$T/out" || fail "$(cat "$T/out")"
}

t_refuses_a_relative_or_root_target_folder() {
  build 'error[E0786]: found invalid metadata files' 101
  local dir
  for dir in / target ""; do
    ! CARGO_TARGET_DIR="$dir" run || { fail "accepted '$dir'"; return; }
    grep -q "CARGO_TARGET_DIR" "$T/out" || { fail "'$dir': $(cat "$T/out")"; return; }
  done
}

t_refuses_without_a_command() {
  ! "$TOOLS/discard-corrupt-target.sh" >"$T/out" 2>&1 || { fail "accepted"; return; }
  grep -q "usage" "$T/out" || { fail "$(cat "$T/out")"; return; }
  [[ -f "$CARGO_TARGET_DIR/debug/deps/libtower.rlib" ]] || fail "target deleted"
}

run_tests "$@"
