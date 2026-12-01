#!/usr/bin/env bash
# Stops the network lab and removes its containers and networks. Images and certificates stay.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
docker compose -f "$HERE/docker-compose.netlab.yaml" --env-file "$HERE/.netlab.env" down --remove-orphans
