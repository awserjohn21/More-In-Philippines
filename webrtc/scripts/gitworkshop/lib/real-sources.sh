# Sourced by the gitworkshop scripts. Finds the real dump.sql and Postman
# files that check-no-real-data.py compares against, and runs the guard.
#
# resolve_real_sources <clone top> [<made-up folder>...]
#   Sets REAL_DUMP and REAL_POSTMAN from GITWORKSHOP_REAL_DUMP and
#   GITWORKSHOP_REAL_POSTMAN, else the clone's webrtc/db/dump.sql and
#   webrtc/postman. Sets REAL_SOURCES_ERROR and returns 1 when they are
#   missing, or when they are the made-up copies (the clone's webrtc/ci/ngit, plus any folder
#   given): once C17 swaps those in on main, the guard would compare made-up
#   with made-up and pass anything.
resolve_real_sources() {
  local top="$1" made_up
  shift
  REAL_DUMP="${GITWORKSHOP_REAL_DUMP:-$top/webrtc/db/dump.sql}"
  REAL_POSTMAN="${GITWORKSHOP_REAL_POSTMAN:-$top/webrtc/postman}"
  local hint="set GITWORKSHOP_REAL_DUMP and GITWORKSHOP_REAL_POSTMAN to a private copy of the real files"
  [[ -f "$REAL_DUMP" ]] || { REAL_SOURCES_ERROR="no real dump.sql at $REAL_DUMP; $hint"; return 1; }
  [[ -d "$REAL_POSTMAN" ]] || { REAL_SOURCES_ERROR="no real Postman folder at $REAL_POSTMAN; $hint"; return 1; }
  for made_up in "$top/webrtc/ci/ngit" "$@"; do
    if [[ -f "$made_up/db/dump.sql" ]] && cmp -s "$REAL_DUMP" "$made_up/db/dump.sql"; then
      REAL_SOURCES_ERROR="$REAL_DUMP is the made-up copy, so nothing real could be checked; $hint"; return 1
    fi
    if [[ -d "$made_up/postman/collections" && -d "$REAL_POSTMAN/collections" ]] \
       && diff -rq "$REAL_POSTMAN/collections" "$made_up/postman/collections" >/dev/null; then
      REAL_SOURCES_ERROR="$REAL_POSTMAN is the made-up copy, so nothing real could be checked; $hint"; return 1
    fi
  done
}

# run_guard <tools folder> <tree>: check-no-real-data.py against the sources
# resolve_real_sources found, with the tools folder's vetted made-up values.
run_guard() {
  python3 -I "$1/check-no-real-data.py" --real-dump "$REAL_DUMP" --real-postman "$REAL_POSTMAN" \
    --allow "$1/made-up-allow.txt" "$2"
}
