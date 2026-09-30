#!/usr/bin/env bash
# Rolls the deploy VM to one image tag: back up, migrate, swap backend/web/yjs/peerjs, health-check,
# and put the previous tag back if the new one doesn't come up.
#
# Runs on the deploy VM, as root, from /opt/autodrafter. Called over the IAP tunnel by the
# `deploy` job in .github/workflows/ci.yaml (tag = the merged commit's SHA) and by
# .github/workflows/rollback.yaml (tag = an earlier deployed SHA).
#
# db and coturn are never touched: they aren't built by CD, and restarting them would drop the
# database connection or live relayed calls for no gain.
#
# Usage: sudo bash /opt/autodrafter/scripts/deploy-roll.sh <image-tag>
set -euo pipefail
cd /opt/autodrafter

NEW_TAG="${1:?usage: deploy-roll.sh <image-tag>}"
DC=(docker compose -f docker-compose.deploy.yaml --env-file .env.deploy)
SERVICES=(backend web yjs peerjs)
DOMAIN=$(grep '^DEPLOY_DOMAIN=' .env.deploy | cut -d= -f2-)
# `latest` is what the last manual deploy left, so the very first CD deploy still has somewhere
# to roll back to.
PREV_TAG=$(cat .deployed-tag 2>/dev/null || echo latest)

echo "==> backing up the database (keeping the last 7)"
mkdir -p backups
"${DC[@]}" exec -T db pg_dump -U test_user -d autodrafter -Fc > "backups/pre-$NEW_TAG.dump"
ls -1t backups/*.dump | tail -n +8 | xargs -r rm --

# Stops here on failure (set -e), before any container has changed.
bash scripts/deploy-migrate.sh

roll() {
  IMAGE_TAG="$1" "${DC[@]}" pull "${SERVICES[@]}"
  IMAGE_TAG="$1" "${DC[@]}" up -d --no-deps "${SERVICES[@]}"
}

# The backend's own /health does a real SELECT 1; the site check goes through Caddy with
# --resolve so it tests TLS and the real hostname without leaving the VM.
healthy() {
  for _ in $(seq 1 18); do # up to 90 s
    if "${DC[@]}" exec -T backend curl -fsS http://localhost:6969/health > /dev/null \
      && curl -fsS -o /dev/null --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/"; then
      return 0
    fi
    sleep 5
  done
  return 1
}

echo "==> rolling to $NEW_TAG (previous: $PREV_TAG)"
# Inside `if`, so a failed pull or up -d falls through to the rollback instead of exiting.
if roll "$NEW_TAG" && healthy; then
  echo "$NEW_TAG" > .deployed-tag
  echo "==> deployed $NEW_TAG"
  exit 0
fi

echo "==> $NEW_TAG failed to come up healthy, rolling back to $PREV_TAG" >&2
if roll "$PREV_TAG" && healthy; then
  echo "==> back on $PREV_TAG" >&2
else
  echo "==> $PREV_TAG is unhealthy too: needs a person now" >&2
fi
exit 1
