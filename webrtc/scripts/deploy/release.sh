#!/usr/bin/env bash
#
# Cuts a versioned release of MoreInLaw - Online from gitworkshop, from a maintainer's
# own machine: what .github/workflows/release.yaml does, for after the move
# (AD.3 in webrtc/docs/gitworkshop/GITWORKSHOP_MIGRATION_REQUIREMENTS.md).
# gitworkshop has no Releases page, so the release is an annotated tag on
# gitworkshop holding the title and the notes, plus the version as a label on
# the commit's four images (the user's choice, 2026-10-23). The GitHub mirror
# carries the tag.
#
# Usage:
#   webrtc/scripts/deploy/release.sh [--repo <nostr-url|folder>] [--stage <stage>] [--summary <text>] <version> [<commit-id>]
#
#   <version>  SemVer without the v: 0.9.1, 1.0.0-rc.1 (no +build: Docker
#              tags cannot hold "+")
#   <commit>   a commit on gitworkshop's main; main's tip by default
#   --stage    alpha (default), beta, "release candidate" or stable; shown in
#              the title, "MoreInLaw 1.0.0 (beta)"
#   --summary  a line above the notes, such as what QA should test
#
# Nothing is built: it refuses a version that exists (as a tag on gitworkshop
# or as a label in Artifact Registry), a commit not on main,
# one without a green maintainer-directed ngit-ci run, or one whose images are
# not in Artifact Registry (it never reached the test server). The notes come
# first, the labels next and the tag last, so a failure leaves no half-made
# release. The tagger is your nostr.npub, never your git name.
#
# Settings: those of deploy-lib.sh.

set -euo pipefail

# shellcheck source=deploy-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/deploy-lib.sh"
SEMVER='^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-(0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*)(\.(0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*))*)?$'

repo="$TEAM_REPO" stage=alpha summary="" args=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo) [[ $# -ge 2 ]] || die "--repo needs a value"; repo="$2"; shift 2 ;;
    --stage) [[ $# -ge 2 ]] || die "--stage needs a value"; stage="$2"; shift 2 ;;
    --summary) [[ $# -ge 2 ]] || die "--summary needs a value"; summary="$2"; shift 2 ;;
    -*) die "unknown option $1" ;;
    *) args+=("$1"); shift ;;
  esac
done
[[ ${#args[@]} -ge 1 && ${#args[@]} -le 2 ]] ||
  die "usage: release.sh [--repo <nostr-url|folder>] [--stage <stage>] [--summary <text>] <version> [<commit-id>]"
version="${args[0]}"
[[ "$version" =~ $SEMVER ]] || die "\"$version\" is not a SemVer version (no leading v, no +build part), such as 0.9.1 or 1.0.0-rc.1"
case "$stage" in
  alpha | beta | "release candidate" | stable) ;;
  *) die "unknown stage \"$stage\"; use alpha, beta, \"release candidate\" or stable" ;;
esac
[[ "$stage" != stable || "$version" != *-* ]] || die "$version has a pre-release part, so it cannot be released as stable"
[[ ${#args[@]} -eq 1 ]] || require_commit_id "${args[1]}"
tag="v$version"
require_repo "$repo"
require_settings AR_HOST GCP_DEPLOY_SA GCP_PROJECT
require_tools git gcloud ngit
npub=$(git config nostr.npub || true)
[[ "$npub" == npub1* ]] || die "no nostr.npub in your git config; the tag is signed off as your npub, never your name"
require_sign_in

WORK="$(mktemp -d "${TMPDIR:-/tmp}/release.XXXXXXXX")"
trap 'rm -rf -- "$WORK"' EXIT

clone_gitworkshop "$repo" "$WORK/src"
cd "$WORK/src"
! git rev-parse -q --verify "refs/tags/$tag" >/dev/null ||
  die "$tag already exists on gitworkshop. Versions are never reused; pick the next one"
sha=$(commit_on_main "${args[1]:-refs/remotes/origin/main}" "$repo") || exit 1

say "checking ngit-ci's result for $sha"
ngit ci status "$sha" --require-ci-trust maintainer-directed ||
  die "ngit-ci has no green result for $sha from a maintainer-directed run; nothing was released"

act_as_cd_deployer
# gitworkshop's one commit carries none of GitHub's tags, but GitHub's releases
# labelled these images, and `tags add` would move such a label silently.
for image in backend web yjs peerjs; do
  labels=$(gcloud artifacts docker tags list "$AR_HOST/$image" --project="$GCP_PROJECT" --format='value(tag)' 2>/dev/null) ||
    die "could not read the tags of $AR_HOST/$image; nothing was released"
  ! grep -qxF "$tag" <<<"$labels" ||
    die "$AR_HOST/$image is already labelled $tag, by an earlier release (perhaps on GitHub). Versions are never reused; pick the next one"
done
for image in backend web yjs peerjs; do
  gcloud artifacts docker images describe "$AR_HOST/$image:$sha" --project="$GCP_PROJECT" --quiet >/dev/null 2>&1 ||
    die "$AR_HOST/$image:$sha is not in the registry, so $sha never reached the test server; nothing was released"
done

# GitHub's compare link would point at commits the mirror rewrote.
notes=$(SUMMARY="$summary" bash webrtc/scripts/release-notes.sh "$tag" "$sha" | grep -v '^\*\*Full changelog\*\*')
if [[ "$stage" == stable ]]; then title="MoreInLaw $version"; else title="MoreInLaw $version ($stage)"; fi
[[ "$version" != *-* ]] || notes="Pre-release: not the latest version.

$notes"
printf '%s\n\n%s\n\n' "$title" "$notes"

printf 'Type %s to release %s as it: ' "$tag" "$sha"
answer=""
read -r answer || true
[[ "$answer" == "$tag" ]] || die "you did not type $tag; nothing was released"

# The registry keeps v* images for good, and an extra label is harmless, so
# labels go first: a failed one leaves no tag behind.
for image in backend web yjs peerjs; do
  gcloud artifacts docker tags add "$AR_HOST/$image:$sha" "$AR_HOST/$image:$tag" --project="$GCP_PROJECT" --quiet ||
    die "could not label $AR_HOST/$image:$sha as $tag; no tag was pushed, so run this again"
done

GIT_COMMITTER_NAME="$npub" GIT_COMMITTER_EMAIL="$npub" git tag -a "$tag" -m "$title" -m "$notes" "$sha"
git push -q origin "refs/tags/$tag"
say "released $sha as $tag ($title)"
