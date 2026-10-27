#!/usr/bin/env bash
# Writes the GitHub Release notes for one MoreInLaw - Online release to stdout: the commits since the
# previous release, grouped by their conventional-commit type (feat, fix, ...), with the scope
# in bold. Used by .github/workflows/release.yaml; safe to run locally to preview the notes.
#
# Usage: release-notes.sh <tag> <sha> [<base>]
#   <tag>   the version being released, e.g. v0.9.1 (only used for the compare link)
#   <sha>   the commit being released
#   <base>  what to list changes since; defaults to the last v* tag before <sha>
# SUMMARY (env, optional): a line or two shown above the lists.
#
# Merge commits are left out: their messages ("Merge pull request #316 from ...") say nothing,
# and the commits they bring in are listed on their own.
set -euo pipefail

tag=$1
sha=$2
base=${3:-$(git describe --tags --abbrev=0 --match 'v[0-9]*' "$sha^" 2> /dev/null || true)}
repo_url="${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY:-main-dev-gh/MIL-Online}"

if [[ -n "${SUMMARY:-}" ]]; then
  printf '%s\n\n' "$SUMMARY"
fi

if [[ -z "$base" ]]; then
  echo "First tagged release of MIL - Online. From the next release on, these notes list what changed since the one before."
  exit 0
fi

# type(scope)!: text -- scope and ! are optional.
re='^([a-z]+)(\(([^)]*)\))?(!)?: +(.+)$'
breaking=() feats=() fixes=() others=()
while IFS= read -r subject; do
  if [[ "$subject" =~ $re ]]; then
    type=${BASH_REMATCH[1]} scope=${BASH_REMATCH[3]} bang=${BASH_REMATCH[4]} text=${BASH_REMATCH[5]}
  else
    type=other scope="" bang="" text=$subject
  fi
  line="- ${scope:+**$scope:** }$text"
  if [[ -n "$bang" ]]; then
    breaking+=("$line")
  elif [[ "$type" == feat ]]; then
    feats+=("$line")
  elif [[ "$type" == fix ]]; then
    fixes+=("$line")
  else
    others+=("$line")
  fi
done < <(git log --no-merges --format=%s "$base..$sha" | awk '!seen[$0]++')

total=$((${#breaking[@]} + ${#feats[@]} + ${#fixes[@]} + ${#others[@]}))
if ((total == 0)); then
  echo "No changes since $base."
  exit 0
fi
printf '%d changes since %s: %d features, %d fixes.\n\n' \
  "$total" "$base" "$((${#feats[@]} + ${#breaking[@]}))" "${#fixes[@]}"

section() {
  local title=$1
  shift
  (($#)) || return 0
  printf '### %s\n\n' "$title"
  printf '%s\n' "$@"
  echo
}
# A breaking change is one that changes how the MoreInLaw - Offline app uses the API: a MAJOR bump.
section "Breaking changes" ${breaking[@]+"${breaking[@]}"}
section "Features" ${feats[@]+"${feats[@]}"}
section "Fixes" ${fixes[@]+"${fixes[@]}"}
if ((${#others[@]})); then
  printf '<details><summary>Other changes (%d): tests, docs, CI, refactors</summary>\n\n' "${#others[@]}"
  printf '%s\n' "${others[@]}"
  printf '\n</details>\n\n'
fi

printf '**Full changelog**: %s/compare/%s...%s\n' "$repo_url" "$base" "$tag"
