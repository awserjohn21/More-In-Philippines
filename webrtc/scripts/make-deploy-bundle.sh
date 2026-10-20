#!/usr/bin/env bash
# Builds the tarball of files a deploy copies to a VM's /opt/autodrafter. Used by both deploy
# workflows, so the test server and production always get the same layout:
#   .github/workflows/ci.yaml                 (deploy job, test server)  -> mode "test"
#   .github/workflows/deploy-production.yaml  (by hand, production)      -> mode "production"
#
# The images carry the app itself; this bundle is only what runs beside them on the VM: the
# compose file, the relay config, the database init files, the deploy/backup scripts, the backup
# timer, the Ops Agent config, and the migrations. .env.deploy is never in it -- it lives only
# on each VM.
#
# Both modes ship the same files today; the mode is kept so each workflow states which server it
# targets. db/dump.sql is in neither: it's the CI fixture and carries 131 real users' data, so it
# must never reach a server. Every server starts from db/prod-schema.sql (docker-compose.deploy.yaml's
# DB_INIT_FILE default), and only when its database volume is empty.
#
# Usage: bash webrtc/scripts/make-deploy-bundle.sh <output.tgz> [test|production]
set -euo pipefail

OUT="${1:?usage: make-deploy-bundle.sh <output.tgz> [test|production]}"
MODE="${2:-test}"
case "$MODE" in
  test | production) ;;
  *) echo "Unknown mode \"$MODE\": use test or production." >&2; exit 1 ;;
esac
case "$OUT" in /*) ;; *) OUT="$PWD/$OUT" ;; esac # absolute, since the tar below changes directory

cd "$(dirname "$0")/../.." # repo root

files=(
  docker-compose.deploy.yaml
  coturn
  db/prod-schema.sql
  scripts/deploy-migrate.sh
  scripts/deploy-roll.sh
  scripts/backup-to-gcs.sh
  deploy/systemd
  deploy/ops-agent
)

# webrtc/* lands at the bundle's top level; the root db/migrations lands at db/migrations, which
# is where deploy-migrate.sh reads it from on the VM.
tar czf "$OUT" -C webrtc "${files[@]}" -C .. db/migrations
echo "==> $OUT ($MODE, $(du -h "$OUT" | cut -f1))"
