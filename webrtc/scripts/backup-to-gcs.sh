#!/usr/bin/env bash
# Nightly database backup to Cloud Storage, for PRODUCTION. Run by the systemd timer in
# deploy/systemd/ (installed by hand on the production VM only -- the test server never runs it).
#
# Separate from deploy-roll.sh's backup, which is taken right before each deploy and stays on
# the VM (last 7 kept). This one leaves the VM, so it survives the VM or its disk being lost.
#
#   1. pg_dump (custom format) into backups/nightly/ on the VM; the last 7 are kept there too.
#   2. Check the dump is a readable archive (pg_restore --list), so a truncated file never
#      counts as a backup.
#   3. Upload it to gs://$BACKUP_BUCKET/nightly/YYYY/MM/autodrafter-<UTC time>.dump, with the
#      VM's own Google token (metadata server). Every name is unique, so the VM's account only
#      needs roles/storage.objectCreator on the bucket: it can add backups but can never read,
#      overwrite or delete one. How long they're kept is the bucket's lifecycle rule, not this
#      script's job.
#
# BACKUP_BUCKET comes from .env.deploy. Without it the script says so and exits successfully,
# so installing the timer on a server with no bucket yet is harmless.
#
# Runs on the VM, as root, from /opt/autodrafter:
#   sudo bash /opt/autodrafter/scripts/backup-to-gcs.sh
# DB_CONTAINER=<name> points it at a plain `docker run` Postgres instead of the compose `db`
# service -- for testing the script locally, not for use on a server. The upload step needs a
# Google Cloud VM's metadata server for its token, so a local run stops there.
set -euo pipefail
cd "$(dirname "$0")/.."

BUCKET=$(sed -n 's/^BACKUP_BUCKET=//p' .env.deploy 2> /dev/null | tail -n 1)
BUCKET=${BUCKET#gs://}
BUCKET=${BUCKET%/}
if [ -z "$BUCKET" ]; then
  echo "BACKUP_BUCKET is not set in .env.deploy: nothing to back up to, skipping."
  exit 0
fi

if [ -n "${DB_CONTAINER:-}" ]; then
  db() { docker exec -i "$DB_CONTAINER" "$@"; }
else
  db() { docker compose -f docker-compose.deploy.yaml --env-file .env.deploy exec -T db "$@"; }
fi

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
DIR=backups/nightly
FILE="$DIR/autodrafter-$STAMP.dump"
OBJECT="nightly/$(date -u +%Y/%m)/autodrafter-$STAMP.dump"
DEST="gs://$BUCKET/$OBJECT"
mkdir -p "$DIR"

echo "==> dumping the database to $FILE"
# Written under a temporary name first, so an interrupted dump never looks like a finished one.
db pg_dump -U test_user -d autodrafter -Fc > "$FILE.partial"
mv "$FILE.partial" "$FILE"

echo "==> checking the dump is a readable archive"
db pg_restore --list < "$FILE" > /dev/null

echo "==> uploading to $DEST"
# Straight to the Cloud Storage upload API rather than `gcloud storage cp` or `gsutil cp`: both
# read the destination first (storage.objects.get / .list), which the VM's add-only account
# (objectCreator) is refused, so every upload failed with a 403 on production's first run. One
# streamed POST needs only storage.objects.create, and ifGenerationMatch=0 makes a name that's
# already taken fail with 412 instead of overwriting. --retry covers timeouts and 5xx only.
TOKEN=$(curl -fsS -H 'Metadata-Flavor: Google' \
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token' \
  | sed -E 's/.*"access_token":"([^"]+)".*/\1/')
curl -fsS --retry 3 -o /dev/null -X POST -T "$FILE" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/octet-stream' \
  "https://storage.googleapis.com/upload/storage/v1/b/$BUCKET/o?uploadType=media&ifGenerationMatch=0&name=${OBJECT//\//%2F}"
unset TOKEN

# Keep the last 7 on the VM as well, for a quick restore without downloading.
find "$DIR" -maxdepth 1 -name 'autodrafter-*.dump' -printf '%T@ %p\n' | sort -rn \
  | tail -n +8 | cut -d' ' -f2- | xargs -r rm --

echo "==> done: $DEST ($(du -h "$FILE" | cut -f1))"
