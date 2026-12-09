#!/usr/bin/env bash
#
# Keeps settings.list and docker-compose.deploy.yaml in step. A setting the compose file reads but
# settings.list does not sort would be missing from every Host's .env.deploy without a word, the
# shape of most "works here, silently off there" bugs (docs/deployment-env-checklist.md). A listed
# setting nothing reads is a typo that install.sh would write for no effect.
#
# Usage:
#   bash webrtc/scripts/standard-setup/tests/settings-parity.test.sh [name-filter]

set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SETUP="$HERE/.."
LIST="$SETUP/settings.list"
COMPOSE="$SETUP/../../docker-compose.deploy.yaml"
PASS=0
FAIL=0

fail() { echo "    $*"; return 1; }

listed_keys() { grep -v '^\s*#' "$LIST" | grep -v '^\s*$' | cut -d'|' -f1; }
# Comment lines are skipped: the compose file's comments mention `${X:-}` as an example.
compose_keys() { grep -v '^\s*#' "$COMPOSE" | grep -oE '\$\{[A-Z_0-9]+' | sed 's/^\${//' | sort -u; }
script_reads() { grep -qw -- "$1" "$SETUP"/*.sh 2>/dev/null; }

test_every_setting_the_compose_file_reads_is_sorted() {
  local missing
  missing=$(comm -23 <(compose_keys) <(listed_keys | sort -u))
  [[ -z "$missing" ]] || fail "not in settings.list: $(echo $missing)"
}

test_every_listed_setting_is_read_by_the_compose_file_or_a_setup_script() {
  local key unread=()
  while read -r key; do
    compose_keys | grep -qxF "$key" || script_reads "$key" || unread+=("$key")
  done < <(listed_keys)
  [[ ${#unread[@]} -eq 0 ]] || fail "listed but read by nothing: ${unread[*]}"
}

test_every_line_has_a_known_kind_and_a_note() {
  local bad
  bad=$(grep -v '^\s*#' "$LIST" | grep -v '^\s*$' |
    grep -vE '^[A-Z][A-Z_0-9]*\|(generate|derive|ask|admin|optional|ours)\|.+$')
  [[ -z "$bad" ]] || fail "malformed: $bad"
}

test_no_setting_is_listed_twice() {
  local dupes
  dupes=$(listed_keys | sort | uniq -d)
  [[ -z "$dupes" ]] || fail "listed twice: $(echo $dupes)"
}

run_test() {
  local name="$1"
  [[ -z "${FILTER:-}" || "$name" == *"$FILTER"* ]] || return 0
  if "$name"; then
    echo "ok   $name"
    PASS=$((PASS + 1))
  else
    echo "FAIL $name"
    FAIL=$((FAIL + 1))
  fi
}

FILTER="${1:-}"
for name in $(declare -F | awk '{print $3}' | grep '^test_'); do run_test "$name"; done
echo "$PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
