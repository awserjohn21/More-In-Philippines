# shellcheck shell=bash
#
# What install.sh, update.sh and backup.sh share: where the server's files are, reading and
# writing .env.deploy, the settings list, and the S3 client. Sourced, never run.
#
# The server folder is the one above scripts/ (the bundle's top level, /opt/moreinlaw in the
# guide); MIL_ROOT overrides it for the tests.

MIL_ROOT="${MIL_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
ENV_FILE="$MIL_ROOT/.env.deploy"
SETTINGS_LIST="${SETTINGS_LIST:-$MIL_ROOT/scripts/standard-setup/settings.list}"
SYSTEMD_DIR="${MIL_SYSTEMD_DIR:-/etc/systemd/system}"
# 2.22.x, the last line before aws-cli sent checksum headers on every upload by default: several
# S3-compatible providers refuse those. The two AWS_*_CHECKSUM_* variables below say the same to a
# newer image, should this pin ever move.
AWS_CLI_IMAGE="amazon/aws-cli:2.22.35"
PROG="$(basename "$0" .sh)"

say() { echo "==> $*"; }
warn() { echo "$PROG: warning: $*" >&2; }
die() { echo "$PROG: $*" >&2; exit 1; }

# The installer's screen: numbered steps whose first result finishes the step's own line. stdout
# only, because prompts must stay on stderr ($(ask …) captures stdout). Colour only when both
# streams are a terminal, so a piped or logged run stays plain text (no-color.org for NO_COLOR).
STEP_TOTAL=9
RESULT_COL=22
STEP_OPEN=0
IN_STEP=0
STOP_STATUS="Nothing was changed on this server."

ui_init() {
  C_BOLD="" C_DIM="" C_GREEN="" C_RED="" C_YELLOW="" C_STOP="" C_RESET=""
  if [[ -t 1 && -t 2 && -z "${NO_COLOR:-}" && "${TERM:-dumb}" != dumb ]]; then
    C_BOLD=$'\e[1m' C_DIM=$'\e[2m' C_GREEN=$'\e[32m' C_RED=$'\e[31m' C_YELLOW=$'\e[33m'
    C_STOP=$'\e[1;97;41m' C_RESET=$'\e[0m'
  fi
}

step() {
  emit step "$1" "$2"
  step_break
  printf '%s%-*s%s' "$C_BOLD" "$RESULT_COL" "[$1/$STEP_TOTAL] $2" "$C_RESET"
  STEP_OPEN=1 IN_STEP=1
}

step_break() {
  [[ $STEP_OPEN == 1 ]] || return 0
  echo
  STEP_OPEN=0
}

_result() {
  if [[ $STEP_OPEN == 1 ]]; then
    STEP_OPEN=0
  elif [[ $IN_STEP == 1 ]]; then
    printf '%*s' "$RESULT_COL" ''
  fi
  if [[ -n "$2" ]]; then printf '%s%s%s %s\n' "$1" "$2" "$C_RESET" "$3"; else printf '%s\n' "$3"; fi
}

ok() { emit ok "$1" && _result "$C_GREEN" ✔ "$1"; }
note_warn() { emit warn "$1" && _result "$C_YELLOW" ▲ "$C_YELLOW$1$C_RESET"; }

detail() { emit detail "$1" && _result "" "" "$1"; }

# The setup page's feed (web/setup_web.py passes the descriptor in MIL_EVENT_FD): one line per
# event, fields split by tabs, so a tab or newline inside a field would split it.
emit() {
  [[ -n "${MIL_EVENT_FD:-}" ]] || return 0
  local f line=""
  for f in "$@"; do
    f=${f//$'\t'/ }
    line+=${f//$'\n'/ }$'\t'
  done
  printf '%s\n' "${line%$'\t'}" >&"$MIL_EVENT_FD"
}

# For whatever a Host may copy (the claim link, the upload rule): a colour code would go along.
plain() {
  step_break
  printf '%s\n' "$1"
}

# $1 what went wrong, $2 the fix, $3 how to check it (empty: nothing to check), $4 what to run
# next. Ends the run.
stop() {
  local again="$4"
  # The page has its own Try again button; a sudo command line would mean nothing there.
  [[ -z "${RUN_AGAIN:-}" ]] || again=${again/#"$RUN_AGAIN"/Try again on this page}
  emit stop "$1" "$2" "$3" "$again" "$STOP_STATUS"
  _result "$C_RED" ✖ "$1"
  echo
  printf '%s STOPPED %s %s\n' "$C_STOP" "$C_RESET" "$STOP_STATUS"
  printf '  %sFix:%s   %s\n' "$C_BOLD" "$C_RESET" "$2"
  [[ -z "$3" ]] || printf '  %sCheck:%s %s\n' "$C_BOLD" "$C_RESET" "$3"
  printf '  %sThen:%s  %s\n' "$C_BOLD" "$C_RESET" "$4"
  exit 1
}

dc() { docker compose -f "$MIL_ROOT/docker-compose.deploy.yaml" --env-file "$ENV_FILE" "$@"; }

# $1: a kind from settings.list. Prints its keys in list order.
settings_of_kind() {
  grep -v '^[[:space:]]*#' "$SETTINGS_LIST" | awk -F'|' -v k="$1" '$2 == k { print $1 }'
}

random_hex32() { openssl rand -hex 32; }

# Docker Compose expands ${...} inside unquoted and double-quoted values, so a firm named
# "A & $mith" would lose its "$mith". Plain values stay bare, because deploy-roll.sh reads
# DEPLOY_DOMAIN and AR_HOST with grep and would keep any quotes.
env_quote() {
  local v="$1"
  if [[ "$v" =~ ^[A-Za-z0-9._:/@,+=-]*$ ]]; then
    printf '%s' "$v"
  else
    v=${v//\\/\\\\}
    v=${v//\"/\\\"}
    v=${v//\$/\\\$}
    printf '"%s"' "$v"
  fi
}

# Prints KEY's value from .env.deploy (the last line wins, as for Compose); fails if absent.
env_get() {
  local key="$1" file="${2:-$ENV_FILE}" line v
  line=$(grep -E "^${key}=" "$file" 2>/dev/null | tail -n 1) || return 1
  v=${line#*=}
  if [[ "$v" == \"*\" && ${#v} -ge 2 ]]; then
    v=${v:1:${#v}-2}
    v=$(printf '%s' "$v" | sed -e 's/\\\(.\)/\1/g')
  elif [[ "$v" == \'*\' && ${#v} -ge 2 ]]; then
    v=${v:1:${#v}-2}
  fi
  printf '%s' "$v"
}

env_has() { grep -qE "^$1=" "${2:-$ENV_FILE}" 2>/dev/null; }

# Replaces KEY's line, or appends one. The file keeps mode 600: it holds every secret.
env_set() {
  local key="$1" value="$2" file="${3:-$ENV_FILE}" tmp
  [[ -f "$file" ]] || { (umask 077 && : >"$file"); }
  tmp=$(umask 077 && mktemp "$file.XXXXXX")
  grep -vE "^${key}=" "$file" >"$tmp" || true
  printf '%s=%s\n' "$key" "$(env_quote "$value")" >>"$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$file"
}

env_unset() {
  local key="$1" file="${2:-$ENV_FILE}" tmp
  [[ -f "$file" ]] || return 0
  tmp=$(umask 077 && mktemp "$file.XXXXXX")
  grep -vE "^${key}=" "$file" >"$tmp" || true
  chmod 600 "$tmp"
  mv -f "$tmp" "$file"
}

# Adds every missing `generate` setting. Prints the keys it added, one per line.
fill_generated() {
  local key
  for key in $(settings_of_kind generate); do
    env_has "$key" && continue
    env_set "$key" "$(random_hex32)"
    echo "$key"
  done
}

# Prints the `derive` and `ask` settings .env.deploy lacks, one per line.
missing_required() {
  local key
  for key in $(settings_of_kind derive) $(settings_of_kind ask); do
    env_has "$key" || echo "$key"
  done
}

# The S3 client, one throwaway container per call. Credentials are passed by name (-e KEY), so
# the secret never appears in the process list. Files to upload or download go through
# $S3_WORK, mounted at /work: a temporary folder, or $1 (backup.sh passes the dump's own folder
# rather than copying a file that can be gigabytes into /tmp). Path-style addressing, as the
# backend uses (storage.rs): MinIO and some others have no per-bucket hostnames.
s3_begin() {
  export AWS_ACCESS_KEY_ID="$STORAGE_ACCESS_KEY_ID"
  export AWS_SECRET_ACCESS_KEY="$STORAGE_SECRET_ACCESS_KEY"
  export AWS_DEFAULT_REGION="$STORAGE_REGION"
  S3_OWN_WORK=""
  if [[ -n "${1:-}" ]]; then
    S3_WORK="$1"
  else
    S3_WORK=$(mktemp -d)
    S3_OWN_WORK="$S3_WORK"
    chmod 755 "$S3_WORK"
  fi
  S3_CFG=$(mktemp -d)
  chmod 755 "$S3_CFG"
  printf '[default]\ns3 =\n    addressing_style = path\n' >"$S3_CFG/config"
}

s3_end() { rm -rf -- "${S3_OWN_WORK:-}" "${S3_CFG:-}"; }

s3() {
  docker run --rm -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -e AWS_DEFAULT_REGION \
    -e AWS_CONFIG_FILE=/cfg/config \
    -e AWS_REQUEST_CHECKSUM_CALCULATION=when_required -e AWS_RESPONSE_CHECKSUM_VALIDATION=when_required \
    -v "$S3_WORK:/work" -v "$S3_CFG:/cfg:ro" \
    "$AWS_CLI_IMAGE" --endpoint-url "$STORAGE_ENDPOINT_URL" "$@"
}

# Loads the STORAGE_* settings from .env.deploy into the shell.
load_storage_settings() {
  local key
  for key in STORAGE_ENDPOINT_URL STORAGE_REGION STORAGE_ACCESS_KEY_ID STORAGE_SECRET_ACCESS_KEY; do
    printf -v "$key" '%s' "$(env_get "$key")"
  done
}

# Writes the backup units with this server's folder in them and (re)starts the timer. Run again
# by update.sh, so a release that changes the units reaches the server.
install_backup_timer() {
  local unit
  mkdir -p "$SYSTEMD_DIR"
  for unit in service timer; do
    sed "s#@ROOT@#$MIL_ROOT#g" "$MIL_ROOT/scripts/standard-setup/systemd/moreinlaw-backup.$unit" \
      >"$SYSTEMD_DIR/moreinlaw-backup.$unit"
  done
  systemctl daemon-reload
  systemctl enable --now moreinlaw-backup.timer
}
