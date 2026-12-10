#!/usr/bin/env bash
#
# Nightly database backup for a Standard setup server, to its own S3-compatible bucket. Started by
# moreinlaw-backup.timer, which install.sh installs; the same steps as our production's
# backup-to-gcs.sh, with the upload made through the S3 client and the server's storage key.
#
#   1. pg_dump (custom format) into backups/nightly/; the last 7 are kept on the server.
#   2. pg_restore --list, so a truncated file never counts as a backup.
#   3. Upload to s3://$BACKUP_BUCKET/nightly/YYYY/MM/moreinlaw-<UTC time>.dump. How long backups
#      are kept is the bucket's delete-after rule, set by the Host (see the guide), not this script.
#
# No BACKUP_BUCKET in .env.deploy: says so and exits successfully.
#
# Run now: sudo systemctl start moreinlaw-backup.service   (or run this file as root)

set -euo pipefail

# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

BUCKET=$(env_get BACKUP_BUCKET || true)
if [[ -z "$BUCKET" ]]; then
  echo "BACKUP_BUCKET is not set in $ENV_FILE: nothing to back up to, skipping."
  exit 0
fi

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
DIR="$MIL_ROOT/backups/nightly"
NAME="moreinlaw-$STAMP.dump"
FILE="$DIR/$NAME"
OBJECT="nightly/$(date -u +%Y/%m)/$NAME"
mkdir -p "$DIR"

say "dumping the database to $FILE"
# Under a temporary name first, so an interrupted dump never looks like a finished one.
if ! dc exec -T db pg_dump -U test_user -d autodrafter -Fc >"$FILE.partial"; then
  rm -f -- "$FILE.partial"
  die "pg_dump failed; no backup was made tonight"
fi
mv "$FILE.partial" "$FILE"

say "checking the dump is a readable archive"
dc exec -T db pg_restore --list <"$FILE" >/dev/null || die "$FILE is not a readable archive; it was not uploaded"

say "uploading to s3://$BUCKET/$OBJECT"
load_storage_settings
s3_begin "$DIR"
trap s3_end EXIT
# A single PUT, so a dump over 5 GB would need the multipart `s3 cp` instead.
s3 s3api put-object --bucket "$BUCKET" --key "$OBJECT" --body "/work/$NAME" >/dev/null ||
  die "the upload to $BUCKET failed; the dump is still on the server at $FILE"

find "$DIR" -maxdepth 1 -name 'moreinlaw-*.dump' -printf '%T@ %p\n' | sort -rn |
  tail -n +8 | cut -d' ' -f2- | xargs -r rm --

say "done: s3://$BUCKET/$OBJECT ($(du -h "$FILE" | cut -f1))"
