#!/usr/bin/env bash
#
# Installs MoreInLaw on a firm's own server (the Standard setup). Run as root from the folder the
# setup image was unpacked into:
#
#   docker run --rm <registry>/setup:latest | tar xz -C /opt/moreinlaw
#   sudo /opt/moreinlaw/scripts/standard-setup/install.sh
#
# It asks four things (domain, storage, the admin's npub if any, the firm's name), checks the
# server, DNS and storage before writing anything, then writes .env.deploy, makes the buckets,
# starts the app with deploy-roll.sh and turns on nightly backups, as nine numbered steps. Every
# check that fails stops it and ends with what to fix, how to check the fix, and what to run then.
# Run again after fixing one: it reuses the saved settings and asks nothing again.
# docs/standard-setup/README.md is the Host's guide.
#
#   --new-claim-link   a fresh one-time admin link, while no admin exists yet
#
# MIL_ROOT, MIL_REGISTRY, MIL_VERSION and MIL_SYSTEMD_DIR override the server folder, the image
# registry, the version and where the backup timer goes, for tests and for trying a release
# from our private registry before it is public.

set -euo pipefail

# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
# Crockford's base32: no I, L, O or U, so a code read aloud or retyped from a phone survives.
CLAIM_ALPHABET=0123456789ABCDEFGHJKMNPQRSTVWXYZ
APP_BUCKET_KEYS=(STORAGE_MEDIA_BUCKET STORAGE_DOCUMENT_BUCKET STORAGE_IDENTITY_BUCKET STORAGE_MESSAGING_BUCKET)
ALL_BUCKET_KEYS=("${APP_BUCKET_KEYS[@]}" BACKUP_BUCKET)
CLAIM_CODE=""
RUN_AGAIN="sudo $MIL_ROOT/scripts/standard-setup/install.sh"
NO_ANSWER_FIX="run it in a terminal, not from a pipe"

# Prompts go to stderr so $(ask ...) captures only the answer.
ask() {
  local answer
  printf '  %s' "$1" >&2
  IFS= read -r answer || { echo >&2; stop "no answer to \"$1\"" "$NO_ANSWER_FIX" "" "$RUN_AGAIN" >&2; }
  printf '%s' "$answer"
}

ask_secret() {
  local answer
  printf '  %s' "$1" >&2
  IFS= read -rs answer || { echo >&2; stop "no answer to \"$1\"" "$NO_ANSWER_FIX" "" "$RUN_AGAIN" >&2; }
  echo >&2
  printf '%s' "$answer"
}

gb() { awk -v m="$1" 'BEGIN { printf "%.1f", m / 1024 }'; }

preflight() {
  local fresh="$1" mem disk port
  step 1 Server
  [[ "$(id -u)" == 0 ]] || stop "not run as root" "put sudo in front" "" "$RUN_AGAIN"
  [[ "$(uname -m)" == x86_64 ]] || stop "this server is $(uname -m); MoreInLaw runs on x86_64 (amd64) only" \
    "use an x86_64 server" "uname -m" "the same install on that server"
  command -v docker >/dev/null ||
    stop "Docker is not installed" "install Docker (see the guide)" "docker version" "$RUN_AGAIN"
  docker version >/dev/null 2>&1 ||
    stop "Docker is not running" "systemctl start docker" "docker version" "$RUN_AGAIN"
  docker compose version >/dev/null 2>&1 || stop "Docker Compose v2 is missing" \
    "install the docker compose plugin (see the guide)" "docker compose version" "$RUN_AGAIN"
  mem=$(free -m | awk '/^Mem:/ { print $2 }')
  ((mem >= 1800)) || stop "$(gb "$mem") GB memory; MoreInLaw needs 2 GB" \
    "use a server with 2 GB or more" "free -h" "$RUN_AGAIN"
  disk=$(df -Pm "$MIL_ROOT" | awk 'NR == 2 { print $4 }')
  ((disk >= 20000)) || stop "$(gb "$disk") GB free on $MIL_ROOT; MoreInLaw needs 20 GB" \
    "free up space or grow the disk" "df -h $MIL_ROOT" "$RUN_AGAIN"
  # Only before the first start: from then on MoreInLaw's own containers hold these ports.
  if [[ "$fresh" == 1 ]]; then
    for port in 80 443 3478; do
      ! ss -Hltnu | awk '{ print $5 }' | grep -qE "[:.]$port\$" ||
        stop "port $port is used by another program" "stop it, for example: systemctl disable --now nginx" \
          "ss -ltnup | grep :$port (prints nothing)" "$RUN_AGAIN"
    done
  fi
  [[ -n "${MIL_VERSION:-}" || -f "$MIL_ROOT/VERSION" ]] || stop "$MIL_ROOT/VERSION is missing" \
    "unpack the setup image into $MIL_ROOT (see the guide)" "ls $MIL_ROOT/VERSION" "$RUN_AGAIN"
  [[ -n "${MIL_REGISTRY:-}" || -f "$MIL_ROOT/REGISTRY" ]] || stop "$MIL_ROOT/REGISTRY is missing" \
    "unpack the setup image into $MIL_ROOT again (see the guide)" "ls $MIL_ROOT/REGISTRY" "$RUN_AGAIN"
  ok "root, x86_64, Docker running, $(gb "$mem") GB memory, $((disk / 1024)) GB free"
}

storage_name() {
  local host
  case "$1" in
    *storage.googleapis.com*) echo "Google Cloud" ;;
    *amazonaws.com*) echo "AWS S3" ;;
    *r2.cloudflarestorage.com*) echo "Cloudflare R2" ;;
    *digitaloceanspaces.com*) echo "DigitalOcean Spaces" ;;
    *) host=${1#*://} && echo "${host%%/*}" ;;
  esac
}

slugify() {
  local s
  s=$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+//; s/-+$//')
  s=${s:0:40}
  s=${s%-}
  [[ ${#s} -ge 2 ]] || s=firm
  printf '%s' "$s"
}

valid_ipv4() {
  local IFS=. part
  [[ "$1" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || return 1
  for part in $1; do ((part <= 255)) || return 1; done
}

ask_questions() {
  local a
  while :; do
    a=$(ask "Site domain, for example moreinlaw.yourfirm.com: ")
    a=$(printf '%s' "$a" | tr '[:upper:]' '[:lower:]' | sed -E 's#^https?://##; s#/+$##; s/^ +//; s/ +$//')
    [[ "$a" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]] && { DOMAIN="$a"; break; }
    echo "    \"$a\" is not a domain name. Type only the name, such as moreinlaw.yourfirm.com." >&2
  done
  while :; do
    a=$(ask "Storage endpoint URL, for example https://s3.eu-west-1.amazonaws.com: ")
    a=${a%/}
    [[ "$a" =~ ^https?://[^[:space:]]+$ ]] && { ENDPOINT="$a"; break; }
    echo "    The endpoint starts with https://, such as https://<account>.r2.cloudflarestorage.com." >&2
  done
  [[ "$ENDPOINT" == https://* ]] || note_warn "the endpoint is plain http: use that only for storage inside your own network"
  while :; do
    a=$(ask "Storage region (auto for Cloudflare R2): ")
    [[ "$a" =~ ^[a-z0-9-]+$ ]] && { REGION="$a"; break; }
    echo "    The region is a short name such as eu-west-1, us-east-1 or auto." >&2
  done
  while :; do
    a=$(ask "Storage access key ID: ")
    [[ -n "$a" && "$a" != *[[:space:]]* ]] && { KEY_ID="$a"; break; }
    echo "    The key ID is one word, with no spaces." >&2
  done
  while :; do
    a=$(ask_secret "Storage secret key (hidden as you type): ")
    [[ -n "$a" ]] && { KEY_SECRET="$a"; break; }
    echo "    The secret cannot be empty." >&2
  done
  while :; do
    a=$(ask "Admin's npub (Enter to skip and get a claim link instead): ")
    a=${a// /}
    [[ -z "$a" || "$a" =~ ^npub1[02-9ac-hj-np-z]{58}$ ]] && { NPUB="$a"; break; }
    echo "    That is not an npub (npub1 followed by 58 letters and digits). Press Enter if unsure." >&2
  done
  while :; do
    a=$(ask "Firm name (other organizations see it): ")
    a=$(printf '%s' "$a" | sed -E 's/^ +//; s/ +$//')
    [[ -n "$a" && ${#a} -le 120 && ! "$a" =~ [[:cntrl:]] ]] && { FIRM="$a"; break; }
    echo "    The name is 1 to 120 characters." >&2
  done
}

confirm_public_ip() {
  local detected a
  detected=$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null ||
    curl -fsS --max-time 5 https://checkip.amazonaws.com 2>/dev/null || true)
  detected=$(printf '%s' "$detected" | tr -d '[:space:]')
  valid_ipv4 "$detected" || detected=""
  while :; do
    if [[ -n "$detected" ]]; then
      a=$(ask "Public IP (providers often hide it; see your console) [$detected]: ")
      a=${a:-$detected}
    else
      a=$(ask "Public IP (it could not be detected; see your provider's console): ")
    fi
    a=${a// /}
    valid_ipv4 "$a" && { PUBLIC_IP="$a"; break; }
    echo "    \"$a\" is not an IPv4 address such as 203.0.113.10." >&2
  done
}

internal_ip() {
  ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -n 1
}

check_dns() {
  local name got
  for name in "$DOMAIN" "turn.$DOMAIN"; do
    got=$(getent ahostsv4 "$name" 2>/dev/null | awk '{ print $1 }' | sort -u | tr '\n' ' ' | sed 's/ $//' || true)
    [[ -n "$got" ]] || stop "$name has no A record" \
      "add one: $name → $PUBLIC_IP, then wait a few minutes" "getent ahostsv4 $name" "$RUN_AGAIN"
    [[ "$got" == "$PUBLIC_IP" ]] || stop "$name points at $got, not this server ($PUBLIC_IP)" \
      "change its A record to $PUBLIC_IP, then wait a few minutes" "getent ahostsv4 $name" "$RUN_AGAIN"
  done
  ok "$DOMAIN and turn.$DOMAIN point at $PUBLIC_IP"
}

confirm_ports() {
  step_break
  cat >&2 <<EOF
  Open these in your provider's firewall (the installer can't check them):
    TCP 80 and 443          the website and its HTTPS certificate
    TCP and UDP 3478        the video relay
    UDP 49152-50175         the video relay's media
EOF
  local a
  a=$(ask "Are they open? [y/N] ")
  [[ "$a" =~ ^[Yy]([Ee][Ss])?$ ]] || stop "ports not confirmed open" \
    "open the ports above in your provider's firewall" "your provider's firewall page" "$RUN_AGAIN, and answer y"
  ok "ports open (you confirmed)"
}

first_error() { grep -m 1 -E 'error|Error|ERROR' <<<"$1" || tail -n 1 <<<"$1"; }

check_storage_key() {
  local fresh="$1" out fix
  if out=$(s3 s3api list-buckets 2>&1); then
    ok "key accepted"
  elif grep -q AccessDenied <<<"$out"; then
    note_warn "the key may not list buckets; the test files will show whether it works"
  else
    fix="re-enter the endpoint, region, key ID and secret"
    [[ "$fresh" == 1 ]] || fix="correct the STORAGE_ lines in $ENV_FILE"
    stop "storage key refused: $(first_error "$out")" "$fix" "the key in your provider's console" "$RUN_AGAIN"
  fi
}

write_settings() {
  local slug suffix
  slug=$(slugify "$FIRM")
  suffix=$(openssl rand -hex 3)
  (umask 077 && : >"$ENV_FILE")
  env_set DEPLOY_DOMAIN "$DOMAIN"
  env_set STORAGE_ENDPOINT_URL "$ENDPOINT"
  env_set STORAGE_REGION "$REGION"
  env_set STORAGE_ACCESS_KEY_ID "$KEY_ID"
  env_set STORAGE_SECRET_ACCESS_KEY "$KEY_SECRET"
  env_set HOST_ORG_NAME "$FIRM"
  env_set TURN_PUBLIC_IP "$PUBLIC_IP"
  env_set TURN_INTERNAL_IP "$INTERNAL_IP"
  env_set AR_HOST "${MIL_REGISTRY:-$(cat "$MIL_ROOT/REGISTRY")}"
  env_set HOST_ORG_URL "https://$DOMAIN"
  env_set HOST_ORG_SLUG "$slug"
  env_set HOST_REGISTRATION_ON_START true
  # Random suffix: bucket names are global on AWS and Google Cloud, so a firm's name alone is
  # likely taken by someone else.
  env_set STORAGE_MEDIA_BUCKET "$slug-$suffix-media"
  env_set STORAGE_DOCUMENT_BUCKET "$slug-$suffix-documents"
  env_set STORAGE_IDENTITY_BUCKET "$slug-$suffix-identity"
  env_set STORAGE_MESSAGING_BUCKET "$slug-$suffix-messaging"
  env_set BACKUP_BUCKET "$slug-$suffix-backups"
  [[ -z "$NPUB" ]] || env_set BOOTSTRAP_SUPER_ADMIN_NPUB "$NPUB"
  fill_generated >/dev/null
  STOP_STATUS="Your settings are saved; the next run reuses them and asks nothing."
  ok "settings saved in $ENV_FILE"
}

cors_json() {
  local methods='"GET","POST","PUT"'
  # Chat attachments are deleted from the browser too.
  [[ "$1" != STORAGE_MESSAGING_BUCKET ]] || methods='"DELETE","GET","POST","PUT"'
  printf '{"CORSRules":[{"AllowedOrigins":["https://%s"],"AllowedMethods":[%s],"AllowedHeaders":["*"],"ExposeHeaders":["Content-Type"],"MaxAgeSeconds":3600}]}' \
    "$DOMAIN" "$methods"
}

gcs_cors_json() {
  local methods='"GET","POST","PUT"'
  [[ "$1" != STORAGE_MESSAGING_BUCKET ]] || methods='"DELETE","GET","POST","PUT"'
  printf '[{"origin":["https://%s"],"method":[%s],"responseHeader":["Content-Type"],"maxAgeSeconds":3600}]' "$DOMAIN" "$methods"
}

create_bucket() {
  local bucket="$1" out
  out=$(s3 s3api create-bucket --bucket "$bucket" 2>&1) && return 0
  grep -q BucketAlreadyOwnedByYou <<<"$out" && return 0
  # AWS outside us-east-1 wants the region named again in the request; others refuse it.
  if grep -qiE 'IllegalLocationConstraint|InvalidLocationConstraint|location.?constraint' <<<"$out"; then
    out=$(s3 s3api create-bucket --bucket "$bucket" --create-bucket-configuration "LocationConstraint=$STORAGE_REGION" 2>&1) &&
      return 0
    grep -q BucketAlreadyOwnedByYou <<<"$out" && return 0
  fi
  detail "could not create $bucket: $(first_error "$out")"
  return 1
}

gcs_cors_xml() {
  local m methods=(GET POST PUT)
  [[ "$1" != STORAGE_MESSAGING_BUCKET ]] || methods=(DELETE GET POST PUT)
  printf '<?xml version="1.0" encoding="UTF-8"?><CorsConfig><Cors><Origins><Origin>https://%s</Origin></Origins><Methods>' "$DOMAIN"
  for m in "${methods[@]}"; do printf '<Method>%s</Method>' "$m"; done
  printf '</Methods><ResponseHeaders><ResponseHeader>Content-Type</ResponseHeader></ResponseHeaders><MaxAgeSec>3600</MaxAgeSec></Cors></CorsConfig>'
}

# Google Cloud refuses S3's CORS document (MalformedBucketConfiguration), but takes its own XML
# form at the same address, signed with the same key; curl signs it, which the S3 client cannot
# do for a body of our choosing. The key goes to curl on stdin, never on its command line.
gcs_put_cors() {
  local key="$1" bucket code id secret
  bucket=$(env_get "$key")
  gcs_cors_xml "$key" >"$S3_WORK/cors.xml"
  id=${STORAGE_ACCESS_KEY_ID//\\/\\\\} secret=${STORAGE_SECRET_ACCESS_KEY//\\/\\\\}
  code=$(printf 'user = "%s:%s"\n' "${id//\"/\\\"}" "${secret//\"/\\\"}" |
    curl -sS -K - --aws-sigv4 "aws:amz:$STORAGE_REGION:s3" -X PUT --data-binary "@$S3_WORK/cors.xml" \
      -H 'Content-Type: application/xml' -o "$S3_WORK/cors.out" -w '%{http_code}' \
      "$STORAGE_ENDPOINT_URL/$bucket?cors" 2>&1) || true
  [[ "$code" == 200 ]] && return 0
  detail "could not set the upload rule on $bucket: HTTP $code $(head -c 200 "$S3_WORK/cors.out" 2>/dev/null)"
  return 1
}

put_cors() {
  local key="$1" bucket out
  [[ "$STORAGE_ENDPOINT_URL" != *storage.googleapis.com* ]] || { gcs_put_cors "$key"; return; }
  bucket=$(env_get "$key")
  cors_json "$key" >"$S3_WORK/cors.json"
  out=$(s3 s3api put-bucket-cors --bucket "$bucket" --cors-configuration file:///work/cors.json 2>&1) && return 0
  detail "could not set the upload rule on $bucket: $(first_error "$out")"
  return 1
}

manual_buckets() {
  local key
  note_warn "Couldn't create or set up every bucket (reasons above). Do it by hand:"
  plain "  1. Create these ${#ALL_BUCKET_KEYS[@]} buckets, private:"
  for key in "${ALL_BUCKET_KEYS[@]}"; do plain "       $(env_get "$key")"; done
  plain "  2. Give the first four this upload (CORS) rule; the chat bucket's also allows DELETE:"
  plain "       $(cors_json STORAGE_MEDIA_BUCKET)"
  plain "       $(cors_json STORAGE_MESSAGING_BUCKET)"
  if [[ "$STORAGE_ENDPOINT_URL" == *storage.googleapis.com* ]]; then
    plain "     On Google Cloud use this format instead, with gcloud storage buckets update gs://<bucket> --cors-file=cors.json:"
    plain "       $(gcs_cors_json STORAGE_MEDIA_BUCKET)"
    plain "       $(gcs_cors_json STORAGE_MESSAGING_BUCKET)"
  fi
  ask "3. Press Enter here when they're ready. The guide shows where, for each provider. " >/dev/null
}

verify_buckets() {
  local key bucket out bad=()
  printf 'moreinlaw install check\n' >"$S3_WORK/probe"
  for key in "${ALL_BUCKET_KEYS[@]}"; do
    bucket=$(env_get "$key")
    rm -f -- "$S3_WORK/probe-back"
    if ! out=$(s3 s3api put-object --bucket "$bucket" --key moreinlaw-install-check --body /work/probe 2>&1) ||
      ! out=$(s3 s3api get-object --bucket "$bucket" --key moreinlaw-install-check /work/probe-back 2>&1) ||
      ! cmp -s "$S3_WORK/probe" "$S3_WORK/probe-back" ||
      ! out=$(s3 s3api delete-object --bucket "$bucket" --key moreinlaw-install-check 2>&1); then
      bad+=("$bucket ($(first_error "${out:-the file read back was different}"))")
    fi
  done
  if [[ ${#bad[@]} -gt 0 ]]; then
    for bucket in "${bad[@]}"; do detail "$bucket"; done
    stop "test file (write, read, delete) failed on the buckets above" "let the key read, write and delete in them" \
      "the buckets' permissions in your provider's console" "$RUN_AGAIN"
  fi
  ok "all ${#ALL_BUCKET_KEYS[@]} buckets work"
}

ensure_buckets() {
  local key failed=0
  for key in "${ALL_BUCKET_KEYS[@]}"; do create_bucket "$(env_get "$key")" || failed=1; done
  for key in "${APP_BUCKET_KEYS[@]}"; do put_cors "$key" || failed=1; done
  [[ $failed -eq 0 ]] || manual_buckets
  verify_buckets
}

# Only the hash is stored: the code is printed once, and .env.deploy is readable by anyone who
# gets root on this server, who could then make themselves admin.
new_claim_code() {
  local b raw="" now
  for b in $(openssl rand 16 | od -An -tu1); do raw+=${CLAIM_ALPHABET:b%32:1}; done
  CLAIM_CODE="${raw:0:4}-${raw:4:4}-${raw:8:4}-${raw:12:4}"
  now=$(date +%s)
  env_set ADMIN_CLAIM_CODE_SHA256 "$(printf '%s' "$raw" | sha256sum | cut -d' ' -f1)"
  env_set ADMIN_CLAIM_EXPIRES_AT "$((now + 86400))"
}

host_count() {
  dc exec -T db psql -U test_user -d autodrafter -tAc "SELECT count(*) FROM users WHERE role = 'host'" | tr -d '[:space:]'
}

db_ready() { dc exec -T db pg_isready -q -U test_user -d autodrafter >/dev/null 2>&1; }

start_app() {
  local version="$1" _
  detail "starting the database and the video relay"
  dc up -d db coturn
  for _ in $(seq 1 36); do db_ready && break; sleep 5; done
  db_ready || stop "the database did not start" "fix what its log says" \
    "docker compose -f $MIL_ROOT/docker-compose.deploy.yaml logs db" "$RUN_AGAIN"
  detail "starting MoreInLaw $version (first time: downloads images, gets the HTTPS certificate)"
  if ! bash "$MIL_ROOT/scripts/deploy-roll.sh" "$version" "$version"; then
    plain ""
    plain "The web server's last certificate messages:"
    dc logs --tail 300 web 2>/dev/null | grep -iE 'acme|certificate|challenge' | tail -n 15 || true
    stop "MoreInLaw did not come up" \
      "open TCP 80 and 443 in your provider's firewall (the HTTPS certificate needs them)" \
      "your provider's firewall page" "$RUN_AGAIN"
  fi
  ok "MoreInLaw $version is up over HTTPS"
}

# The backend logs one [REGISTRATION] line at start (host_registration.rs).
check_registration() {
  local line="" _
  for _ in $(seq 1 12); do
    line=$(dc logs --tail 500 backend 2>/dev/null | grep -F '[REGISTRATION]' | tail -n 1 || true)
    [[ -z "$line" ]] || break
    sleep 5
  done
  if [[ "$line" == *published* ]]; then
    ok "published: other MoreInLaw organizations can now find this firm"
  elif [[ -n "$line" ]]; then
    note_warn "the registration was not published, so other organizations cannot find this firm yet: ${line#*\[REGISTRATION\] }"
  else
    note_warn "the backend has not reported its registration yet; check later with: docker compose -f $MIL_ROOT/docker-compose.deploy.yaml logs backend | grep REGISTRATION"
  fi
}

label() { printf '  %s%-10s%s %s\n' "$C_BOLD" "$1:" "$C_RESET" "$2"; }

print_done() {
  local npub
  npub=$(env_get BOOTSTRAP_SUPER_ADMIN_NPUB || true)
  step_break
  echo
  printf '%s%sDone.%s\n' "$C_BOLD" "$C_GREEN" "$C_RESET"
  echo
  label Site "https://$DOMAIN"
  if [[ -n "$CLAIM_CODE" && "$(host_count)" == 0 ]]; then
    label Admin "send this one-time link to the admin only (works once, for 24 hours):"
    plain "             https://$DOMAIN/claim-admin?code=$CLAIM_CODE"
    echo "             Whoever opens it first becomes the admin."
    echo "             New link: $RUN_AGAIN --new-claim-link"
  elif [[ -n "$npub" ]]; then
    label Admin "$npub signs in at https://$DOMAIN and lands on the Host Dashboard."
  else
    label Admin "already claimed."
  fi
  label Settings "save a copy of $ENV_FILE off this server now."
  echo "             Without it, stored chats and lawyers' verification files are lost for good."
  label Backups "nightly to $(env_get BACKUP_BUCKET). Add a delete-after rule to it (see the guide)."
}

new_claim_link() {
  local again="$RUN_AGAIN --new-claim-link" hosts tag
  STOP_STATUS="Nothing was changed."
  [[ "$(id -u)" == 0 ]] || stop "not run as root" "put sudo in front" "" "$again"
  [[ -f "$ENV_FILE" ]] || stop "MoreInLaw is not installed here yet" "run install.sh first" "ls $ENV_FILE" "$RUN_AGAIN"
  hosts=$(host_count) || stop "can't reach the database" "make sure MoreInLaw is running" \
    "docker compose -f $MIL_ROOT/docker-compose.deploy.yaml ps db" "$again"
  [[ "$hosts" == 0 ]] || stop "an admin already exists, so a claim link would do nothing" \
    "nothing: the admin signs in with their own key" "" "nothing to run"
  new_claim_code
  STOP_STATUS="The old claim link no longer works, and no new one was shown."
  tag=$(cat "$MIL_ROOT/.deployed-tag" 2>/dev/null) || stop "no .deployed-tag on this server" \
    "finish install.sh first" "ls $MIL_ROOT/.deployed-tag" "$RUN_AGAIN"
  # IMAGE_TAG as deployed: without it Compose would swap the backend for the `latest` image.
  IMAGE_TAG="$tag" APP_VERSION="$(cat "$MIL_ROOT/.deployed-version" 2>/dev/null || echo "$tag")" \
    dc up -d --no-deps backend
  DOMAIN=$(env_get DEPLOY_DOMAIN)
  echo
  echo "New one-time admin link (the old one no longer works). It works once, for 24 hours:"
  plain "  https://$DOMAIN/claim-admin?code=$CLAIM_CODE"
}

main() {
  ui_init
  case "${1:-}" in
    --new-claim-link) new_claim_link; return ;;
    "") ;;
    *) stop "unknown option $1" "the only option is --new-claim-link" "" "$RUN_AGAIN" ;;
  esac
  local version fresh=1 missing
  [[ ! -f "$ENV_FILE" ]] || {
    fresh=0
    STOP_STATUS="Your settings are saved; the next run reuses them and asks nothing."
  }
  version="${MIL_VERSION:-$(cat "$MIL_ROOT/VERSION" 2>/dev/null || true)}"
  printf '%sMoreInLaw installer%s %s%s%s%s\n\n' "$C_BOLD" "$C_RESET" "$C_DIM" "${version:+$version · }" "$MIL_ROOT" "$C_RESET"
  preflight "$fresh"
  version="${MIL_VERSION:-$(cat "$MIL_ROOT/VERSION")}"

  step 2 "Setup details"
  if [[ $fresh == 1 ]]; then
    step_break
    ask_questions
    ok "$DOMAIN, $(storage_name "$ENDPOINT") storage, $([[ -n "$NPUB" ]] && echo "admin npub" || echo "admin claim link")"
    step 3 "Public IP"
    step_break
    confirm_public_ip
    INTERNAL_IP=$(internal_ip)
    valid_ipv4 "$INTERNAL_IP" || stop "can't find this server's network address" \
      "check the server's network settings" "ip -4 route get 1.1.1.1" "$RUN_AGAIN"
    ok "$PUBLIC_IP"
  else
    missing=$(missing_required | tr '\n' ' ')
    missing=${missing% }
    [[ -z "$missing" ]] || stop "$ENV_FILE lacks $missing" \
      "add them, or move the file away to start over" "grep -E '^(${missing// /|})=' $ENV_FILE" "$RUN_AGAIN"
    ok "reused from $ENV_FILE"
    DOMAIN=$(env_get DEPLOY_DOMAIN)
    PUBLIC_IP=$(env_get TURN_PUBLIC_IP)
    step 3 "Public IP"
    ok "$PUBLIC_IP (saved)"
  fi
  step 4 DNS
  check_dns
  step 5 Firewall
  confirm_ports

  if [[ $fresh == 1 ]]; then
    STORAGE_ENDPOINT_URL="$ENDPOINT" STORAGE_REGION="$REGION"
    STORAGE_ACCESS_KEY_ID="$KEY_ID" STORAGE_SECRET_ACCESS_KEY="$KEY_SECRET"
  else
    load_storage_settings
  fi
  s3_begin
  trap s3_end EXIT
  step 6 Storage
  check_storage_key "$fresh"
  if [[ $fresh == 1 ]]; then write_settings; else fill_generated >/dev/null; fi
  ensure_buckets

  # A re-run cannot reprint the old code (only its hash is kept), so it makes a new one.
  env_has BOOTSTRAP_SUPER_ADMIN_NPUB || new_claim_code

  step 7 Start
  start_app "$version"
  step 8 Backups
  # systemd's "Created symlink" lines would break the step line, so they show only on a failure.
  # Not `|| …`: that would switch off set -e inside, and a failed step in the middle would pass.
  local timer_rc line
  set +e
  (set -e && install_backup_timer) >"$S3_WORK/timer.log" 2>&1
  timer_rc=$?
  set -e
  if [[ $timer_rc -ne 0 ]]; then
    while IFS= read -r line; do detail "$line"; done < <(tail -n 10 "$S3_WORK/timer.log")
    stop "nightly backups could not be turned on" "fix the error above" \
      "systemctl status moreinlaw-backup.timer" "$RUN_AGAIN"
  fi
  ok "nightly to $(env_get BACKUP_BUCKET)"
  step 9 Registration
  check_registration
  print_done
}

main "$@"
