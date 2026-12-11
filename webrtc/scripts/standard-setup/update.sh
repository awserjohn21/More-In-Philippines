#!/usr/bin/env bash
#
# Moves a Standard setup server to another MoreInLaw release. Run as root:
#
#   sudo /opt/moreinlaw/scripts/standard-setup/update.sh 1.3.0    # or no version: the latest
#
#   1. Downloads that release's setup image (the files beside the images).
#   2. Compares .env.deploy with the release's settings list: a new secret is made and added; a
#      new setting the Host must answer stops the update, named, before anything changes.
#   3. Keeps the current files in .previous-bundle/ and puts the release's in their place.
#   4. Runs deploy-roll.sh: backup, migrations, the new containers, health check, and the
#      previous version back if the new one does not come up. On failure the previous files
#      are put back too. .env.deploy and backups/ are never replaced.
#
# An older version works the same way, as a rollback: migrations only ever add, so the older
# images still run on the newer database.

set -euo pipefail

# Bash reads a script while it runs it, and step 3 replaces this very file: carry on from a copy.
if [[ -z "${MIL_UPDATE_COPY:-}" ]]; then
  here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  copy="$(mktemp -d)"
  cp "$here/update.sh" "$here/lib.sh" "$copy/"
  MIL_UPDATE_COPY="$copy" MIL_ROOT="${MIL_ROOT:-$(cd "$here/../.." && pwd)}" exec bash "$copy/update.sh" "$@"
fi

# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
BUNDLE_ITEMS=(docker-compose.deploy.yaml coturn db scripts VERSION REGISTRY)
PREVIOUS="$MIL_ROOT/.previous-bundle"

# $1: a folder holding a whole bundle. Replaces the server's bundle files with its.
put_bundle() {
  local item
  for item in "${BUNDLE_ITEMS[@]}"; do
    rm -rf -- "${MIL_ROOT:?}/$item"
    [[ ! -e "$1/$item" ]] || cp -a "$1/$item" "$MIL_ROOT/"
  done
}

note_of() { awk -F'|' -v k="$1" '$1 == k { print $3 }' "$2"; }

main() {
  [[ "$(id -u)" == 0 ]] || die "run it as root: sudo $0 ${1:-}"
  [[ -f "$ENV_FILE" ]] || die "$ENV_FILE is missing, so MoreInLaw is not installed here; run install.sh first"
  local tag="latest" registry version new_list missing added key item
  if [[ -n "${1:-}" ]]; then
    [[ "$1" =~ ^v?[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] ||
      die "\"$1\" is not a version; give one such as 1.3.0, or nothing for the latest"
    tag="v${1#v}"
  fi
  registry=$(env_get AR_HOST) || die "$ENV_FILE has no AR_HOST; it says where the images come from"

  STAGE=$(mktemp -d)
  trap 'rm -rf -- "$STAGE" "$MIL_UPDATE_COPY"' EXIT
  say "downloading the files of $tag"
  docker pull -q "$registry/setup:$tag" >/dev/null ||
    die "could not download $registry/setup:$tag. Check the version and this server's internet access (if the registry is private, sign this server in to it as root); nothing was changed"
  docker run --rm "$registry/setup:$tag" >"$STAGE/setup.tgz"
  mkdir -p "$STAGE/new"
  tar xzf "$STAGE/setup.tgz" -C "$STAGE/new" || die "the files of $tag could not be unpacked; nothing was changed"
  version=$(cat "$STAGE/new/VERSION" 2>/dev/null) || die "the files of $tag carry no VERSION; nothing was changed"
  new_list="$STAGE/new/scripts/standard-setup/settings.list"
  [[ -f "$new_list" ]] || die "the files of $tag carry no settings list; nothing was changed"

  missing=$(SETTINGS_LIST="$new_list" missing_required)
  if [[ -n "$missing" ]]; then
    echo "$version needs settings this server does not have yet:" >&2
    for key in $missing; do echo "  $key: $(note_of "$key" "$new_list")" >&2; done
    die "add them to $ENV_FILE (the release notes say what to put), then run update.sh again. Nothing was changed"
  fi
  added=$(SETTINGS_LIST="$new_list" fill_generated)
  if [[ -n "$added" ]]; then
    say "$version adds new secrets, now in $ENV_FILE: $(echo $added)"
    say "save a new copy of $ENV_FILE off this server: the old copy lacks them"
  fi

  rm -rf -- "$PREVIOUS"
  mkdir -p "$PREVIOUS"
  for item in "${BUNDLE_ITEMS[@]}"; do
    [[ ! -e "$MIL_ROOT/$item" ]] || cp -a "$MIL_ROOT/$item" "$PREVIOUS/"
  done
  put_bundle "$STAGE/new"

  say "moving to $version"
  if bash "$MIL_ROOT/scripts/deploy-roll.sh" "$version" "$version"; then
    install_backup_timer
    say "updated to $version"
    return 0
  fi
  put_bundle "$PREVIOUS"
  die "the update to $version failed. The lines above say whether the previous version came back; its files are back in place"
}

main "$@"
