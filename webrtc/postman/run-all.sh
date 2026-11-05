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
  COLLECTION_FILE="$name" NEWMAN_DELAY_MS=1 docker compose --env-file .env.test run --rm newman
done
