#!/usr/bin/env bash
# Runs every domain collection under postman/collections/ sequentially against
# the local Docker Compose stack. Mirrors what CI's matrix runs in parallel.
#
# test-db and backend both boot once at the very start (that boot is the
# reset -- a fresh test-db container loads straight from dump.sql) and stay
# up for the whole run. Domains run back-to-back against that same state,
# since they're split by feature area and shouldn't collide on data. If two
# domains ever do turn out to depend on the same fixture data, that's a real
# test-isolation bug worth finding, not something to paper over here.
#
# Usage (from webrtc/): ./postman/run-all.sh
set -euo pipefail
cd "$(dirname "$0")/.."

trap 'docker compose --env-file .env.test down -v' EXIT

echo "==> Booting test-db + backend (fresh reset, stay up for the whole run)"
docker compose --env-file .env.test up -d --wait test-db backend paywall

for collection in postman/collections/*.json; do
  name="$(basename "$collection")"
  echo "==> Running $name"
  # tickets.json fires a handful of requests at the real, unmodified /api/tickets rate
  # limiter (1 req/sec refill past its burst of 20) -- pace requests to match so the
  # suite exercises production's actual limiter instead of tripping it via Newman's
  # speed. Comfortably under the burst since the ticket board was removed (issue #272 /
  # AD-100), but the pacing is cheap and worth keeping.
  delay_ms=1
  if [ "$name" = "tickets.json" ]; then
    delay_ms=1000
  fi
  COLLECTION_FILE="$name" NEWMAN_DELAY_MS="$delay_ms" docker compose --env-file .env.test run --rm newman
done
