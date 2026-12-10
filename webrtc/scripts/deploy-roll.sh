#!/usr/bin/env bash
# Rolls the deploy VM to one image tag: back up, migrate, swap backend/paywall/web/yjs/peerjs, health-check,
# and put the previous tag back if the new one doesn't come up.
#
# Runs on the deploy VM, as root, in the folder above its own (/opt/autodrafter on our VMs, where
# a Standard setup server puts it elsewhere). Called over the IAP tunnel by
# scripts/deploy/deploy-test.sh and deploy-production.sh (tag = the deployed commit's SHA) and by
# scripts/deploy/rollback.sh (tag = an earlier deployed SHA).
#
# db and coturn are never touched: they aren't built by CD, and restarting them would drop the
# database connection or live relayed calls for no gain.
#
# The optional second argument is the release label (`git describe`, e.g. v0.9.0 or
# v0.9.0-3-gabc1234) the backend reports at GET /api/version. It defaults to the image tag, so
# older callers still work.
#
# Usage: sudo bash /opt/autodrafter/scripts/deploy-roll.sh <image-tag> [release-label]
set -euo pipefail
cd "$(dirname "$0")/.."

NEW_TAG="${1:?usage: deploy-roll.sh <image-tag> [release-label]}"
NEW_VERSION="${2:-$NEW_TAG}"
DC=(docker compose -f docker-compose.deploy.yaml --env-file .env.deploy)
# paywall runs the second binary from the backend image (payments, refunds, pro bono codes).
# It was missing here, so no deploy ever created or updated it.
SERVICES=(backend paywall web yjs peerjs)
DOMAIN=$(grep '^DEPLOY_DOMAIN=' .env.deploy | cut -d= -f2-)
AR_HOST=$(grep '^AR_HOST=' .env.deploy | cut -d= -f2-)
# Which Caddy config the web container runs (docker-compose.deploy.yaml). Unset = Caddyfile, the
# test server: Caddy terminates HTTPS itself. Caddyfile.lb = production: plain HTTP on :80 behind
# Google's load balancer. sed rather than grep, so an absent line isn't a failure under pipefail.
CADDYFILE=$(sed -n 's/^CADDYFILE=//p' .env.deploy | tail -n 1)
# `latest` is what the last manual deploy left, so the very first CD deploy still has somewhere
# to roll back to.
PREV_TAG=$(cat .deployed-tag 2>/dev/null || echo latest)
# A rollback puts back the previous label with the previous images, so /api/version never
# claims a release the server isn't running.
PREV_VERSION=$(cat .deployed-version 2>/dev/null || echo "$PREV_TAG")

# Postgres answers "in recovery mode" while it replays its log after a crash (an OOM kill, a VM
# restart). That is minutes at worst, and nothing here has changed yet, so waiting is safe; a
# bare pg_dump would fail the whole deploy on it.
db_ready() { "${DC[@]}" exec -T db pg_isready -q -U test_user -d autodrafter; }
if ! db_ready; then
  echo "==> waiting for the database to accept connections (recovering from a crash?)"
  for _ in $(seq 1 36); do # up to 3 min
    sleep 5
    db_ready && break
  done
  if ! db_ready; then
    echo "==> the database is not accepting connections; check 'docker compose logs db' before re-running" >&2
    exit 1
  fi
fi

echo "==> backing up the database (keeping the last 7)"
mkdir -p backups
"${DC[@]}" exec -T db pg_dump -U test_user -d autodrafter -Fc > "backups/pre-$NEW_TAG.dump"
ls -1t backups/*.dump | tail -n +8 | xargs -r rm --

# Stops here on failure (set -e), before any container has changed.
bash scripts/deploy-migrate.sh

roll() {
  IMAGE_TAG="$1" APP_VERSION="$2" "${DC[@]}" pull "${SERVICES[@]}"
  IMAGE_TAG="$1" APP_VERSION="$2" "${DC[@]}" up -d --no-deps "${SERVICES[@]}"
}

# GET a path through Caddy, from the VM itself, the way a browser would reach it.
if [ "$CADDYFILE" = "Caddyfile.lb" ]; then
  site() { curl -fsS --max-time 5 "http://127.0.0.1$1"; }
else
  # --resolve tests TLS and the real hostname without leaving the VM.
  site() { curl -fsS --max-time 5 --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN$1"; }
fi

# A WebSocket upgrade to a doc name yjs-server.cjs refuses: its 403 proves the /yjs route reaches
# yjs (a plain GET would hang -- that server has no HTTP handler). Logs one harmless
# `[yjs] upgrade denied (403): bad doc name "deploy-healthcheck"` line per check.
yjs_status() {
  local url
  if [ "$CADDYFILE" = "Caddyfile.lb" ]; then url="http://127.0.0.1/yjs/deploy-healthcheck"
  else url="https://$DOMAIN/yjs/deploy-healthcheck"; fi
  curl -sS -o /dev/null -w '%{http_code}' --max-time 5 --http1.1 --resolve "$DOMAIN:443:127.0.0.1" \
    -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \
    -H 'Sec-WebSocket-Key: ZGVwbG95LWhlYWx0aGNoZWNr' "$url" || true
}

# The paywall answers an unauthenticated settings request with its own 401; the SPA fallback
# would answer 200, so this proves /paywall reaches the paywall service.
paywall_status() {
  local url
  if [ "$CADDYFILE" = "Caddyfile.lb" ]; then url="http://127.0.0.1/paywall/probono-settings/0"
  else url="https://$DOMAIN/paywall/probono-settings/0"; fi
  curl -sS -o /dev/null -w '%{http_code}' --max-time 5 --resolve "$DOMAIN:443:127.0.0.1" "$url" || true
}

# Each check looks for that service's own answer, not just a 200: a missing route falls through to
# the SPA, which answers 200 with index.html to everything.
routes_ok() {
  [ "$(site /backend/health)" = "ok" ] \
    && [[ "$(site /peerjs/)" == *'"PeerJS Server"'* ]] \
    && [ "$(yjs_status)" = "403" ] \
    && [ "$(paywall_status)" = "401" ]
}

# Web images from before the path routes (anything older than caddy/routes.caddy) only have the
# old per-port layout. Checking them for /backend etc. would fail every rollback to such a commit
# -- and a failed rollback here means switching BACK to the broken new version. So the route
# checks apply only to images that carry the routes.
has_routes() {
  docker run --rm --entrypoint test "$AR_HOST/web:$1" -f /etc/caddy/routes.caddy 2>/dev/null
}

# The backend's own /health does a real SELECT 1; the site check goes through Caddy. The paywall
# has no /health route, so its container check is "does the port answer at all" (no -f).
healthy() {
  local check_routes=false
  has_routes "$1" && check_routes=true
  for _ in $(seq 1 18); do # up to 90 s
    if "${DC[@]}" exec -T backend curl -fsS http://localhost:6969/health > /dev/null \
      && "${DC[@]}" exec -T paywall curl -sS -o /dev/null http://localhost:8084/ \
      && site / > /dev/null \
      && { [ "$check_routes" = false ] || routes_ok; }; then
      return 0
    fi
    sleep 5
  done
  echo "==> health check failed for $1 (path routes checked: $check_routes)" >&2
  return 1
}

echo "==> rolling to $NEW_TAG ($NEW_VERSION) (previous: $PREV_TAG ($PREV_VERSION))"
# Inside `if`, so a failed pull or up -d falls through to the rollback instead of exiting.
if roll "$NEW_TAG" "$NEW_VERSION" && healthy "$NEW_TAG"; then
  echo "$NEW_TAG" > .deployed-tag
  echo "$NEW_VERSION" > .deployed-version
  echo "==> deployed $NEW_TAG ($NEW_VERSION)"
  # Every deploy pulls four SHA-tagged images and nothing removed the old ones: 182 images filled
  # the test VM's 30 GB disk, and Postgres crashed when it could no longer write its log. Only after
  # a healthy deploy, so a failed one still has the previous images to roll back to; a rollback
  # pulls from the registry anyway. A failed cleanup must not fail a deploy that is already live.
  docker image prune -a -f > /dev/null || echo "==> could not prune old images; check the disk" >&2
  exit 0
fi

echo "==> $NEW_TAG failed to come up healthy, rolling back to $PREV_TAG" >&2
if roll "$PREV_TAG" "$PREV_VERSION" && healthy "$PREV_TAG"; then
  echo "==> back on $PREV_TAG" >&2
else
  echo "==> $PREV_TAG is unhealthy too: needs a person now" >&2
fi
exit 1
