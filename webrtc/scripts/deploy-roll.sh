#!/usr/bin/env bash
# Rolls the deploy VM to one image tag: back up, migrate, swap backend/paywall/web/yjs/peerjs, health-check,
# and put the previous tag back if the new one doesn't come up.
#
# Runs on the deploy VM, as root, from /opt/autodrafter. Called over the IAP tunnel by the
# `deploy` job in .github/workflows/ci.yaml (tag = the merged commit's SHA) and by
# .github/workflows/rollback.yaml (tag = an earlier deployed SHA).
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
cd /opt/autodrafter

NEW_TAG="${1:?usage: deploy-roll.sh <image-tag> [release-label]}"
NEW_VERSION="${2:-$NEW_TAG}"
DC=(docker compose -f docker-compose.deploy.yaml --env-file .env.deploy)
# paywall runs the second binary from the backend image (payments, refunds, pro bono codes).
# It was missing here, so no deploy ever created or updated it.
SERVICES=(backend paywall web yjs peerjs)
DOMAIN=$(grep '^DEPLOY_DOMAIN=' .env.deploy | cut -d= -f2-)
# `latest` is what the last manual deploy left, so the very first CD deploy still has somewhere
# to roll back to.
PREV_TAG=$(cat .deployed-tag 2>/dev/null || echo latest)
# A rollback puts back the previous label with the previous images, so /api/version never
# claims a release the server isn't running.
PREV_VERSION=$(cat .deployed-version 2>/dev/null || echo "$PREV_TAG")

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

# The backend's own /health does a real SELECT 1; the site check goes through Caddy with
# --resolve so it tests TLS and the real hostname without leaving the VM. The paywall has no
# /health route, so its check is "does the port answer at all" (no -f: any HTTP status counts).
healthy() {
  for _ in $(seq 1 18); do # up to 90 s
    if "${DC[@]}" exec -T backend curl -fsS http://localhost:6969/health > /dev/null \
      && "${DC[@]}" exec -T paywall curl -sS -o /dev/null http://localhost:8084/ \
      && curl -fsS -o /dev/null --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/"; then
      return 0
    fi
    sleep 5
  done
  return 1
}

echo "==> rolling to $NEW_TAG ($NEW_VERSION) (previous: $PREV_TAG ($PREV_VERSION))"
# Inside `if`, so a failed pull or up -d falls through to the rollback instead of exiting.
if roll "$NEW_TAG" "$NEW_VERSION" && healthy; then
  echo "$NEW_TAG" > .deployed-tag
  echo "$NEW_VERSION" > .deployed-version
  echo "==> deployed $NEW_TAG ($NEW_VERSION)"
  exit 0
fi

echo "==> $NEW_TAG failed to come up healthy, rolling back to $PREV_TAG" >&2
if roll "$PREV_TAG" "$PREV_VERSION" && healthy; then
  echo "==> back on $PREV_TAG" >&2
else
  echo "==> $PREV_TAG is unhealthy too: needs a person now" >&2
fi
exit 1
