# shellcheck shell=bash
#
# What the maintainer deploy scripts in this folder share: their settings,
# the sign-in check, the clone of gitworkshop and the calls to the VM, so a
# fix to one (such as naming the Google Cloud project) reaches them all.
# Sourced, never run.
#
# Every setting comes from one file, deploy.env (see deploy.env.example), or
# from the shell, which wins. None has a default: a fork that inherited
# MoreInLaw's project, registry or repository would build and deploy into
# ours, so a missing setting stops the script before it touches anything.
# DEPLOY_AS_SELF=1 when gcloud is already signed in as the deploy account
# (the mini PC's test-deployer key).

# Beside the scripts, git-ignored: one place to edit in a clone and in
# serverlan's copy alike.
DEPLOY_ENV_FILE="${DEPLOY_ENV_FILE:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/deploy.env}"
PROG="$(basename "$0" .sh)"

# A release version: SemVer without the v and without +build (Docker tags cannot hold "+").
SEMVER='^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-(0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*)(\.(0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*))*)?$'

die() { echo "$PROG: $*" >&2; exit 1; }
say() { echo "==> $*"; }

# Parsed, never sourced: serverlan's systemd units load the same file, so it
# keeps systemd's KEY=value form, and a stray $( ) in it must not run.
load_deploy_env() {
  local line key value
  [[ -f "$DEPLOY_ENV_FILE" ]] || return 0
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ "$line" =~ ^[[:space:]]*([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || continue
    key="${BASH_REMATCH[1]}" value="${BASH_REMATCH[2]}"
    [[ -z "${!key+set}" ]] || continue
    if [[ "$value" =~ ^\"(.*)\"$ || "$value" =~ ^\'(.*)\'$ ]]; then value="${BASH_REMATCH[1]}"; fi
    export "$key=$value"
  done <"$DEPLOY_ENV_FILE"
}
load_deploy_env

TEAM_REPO="${TEAM_REPO:-}"
AR_HOST="${AR_HOST:-}"
GCP_DEPLOY_SA="${GCP_DEPLOY_SA:-}"
GCP_PROJECT="${GCP_PROJECT:-}"
VM="${VM_NAME:-}"
ZONE="${VM_ZONE:-}"
RETRY_SLEEP="${DEPLOY_RETRY_SLEEP:-20}"

# Before any gcloud call, so a fork missing one never reaches anyone's project.
require_settings() {
  local name missing=()
  for name in "$@"; do
    [[ -n "${!name:-}" ]] || missing+=("$name")
  done
  [[ ${#missing[@]} -eq 0 ]] ||
    die "set ${missing[*]} in $DEPLOY_ENV_FILE (see webrtc/scripts/deploy/deploy.env.example); nothing was touched"
}

# $1: the repository the script was given, --repo or TEAM_REPO.
require_repo() {
  [[ -n "$1" ]] || die "set TEAM_REPO in $DEPLOY_ENV_FILE, or pass --repo; nothing was touched"
}

# $1: the argument given as the commit to deploy.
require_commit_id() {
  [[ "$1" =~ ^[0-9a-f]{7,40}$ ]] || die "\"$1\" is not a commit id; give the id of a commit on gitworkshop's main"
}

require_tools() {
  local tool
  for tool in "$@"; do
    command -v "$tool" >/dev/null || die "$tool is not installed"
  done
}

# As yourself: acting as cd-deployer starts from your own sign-in.
require_sign_in() {
  gcloud auth print-access-token >/dev/null 2>&1 ||
    die "your Google sign-in has expired; run gcloud auth login, then try again"
}

# `git clone nostr://` has hung; the grasp server's https address answers.
git_url_of() {
  if [[ "$1" =~ ^nostr://([^/]+)/([^/]+)/(.+)$ ]]; then
    echo "https://${BASH_REMATCH[2]}/${BASH_REMATCH[1]}/${BASH_REMATCH[3]}.git"
  else
    echo "$1"
  fi
}

# ngit needs origin to be the nostr:// address to find the repository.
# GITWORKSHOP_CACHE names a mirror kept between runs: the clone is then made
# from it after a fetch, which costs almost nothing when nothing is new.
clone_gitworkshop() {
  local repo="$1" dir="$2" url cache="${GITWORKSHOP_CACHE:-}"
  url="$(git_url_of "$repo")"
  say "cloning $repo"
  if [[ -z "$cache" ]]; then
    git clone -q "$url" "$dir"
  else
    if [[ -d "$cache/objects" ]]; then
      git -C "$cache" remote set-url origin "$url"
      git -C "$cache" fetch -q --prune origin
    else
      # A half-made mirror would fail every later run.
      git clone -q --mirror "$url" "$cache" || { rm -rf -- "$cache"; return 1; }
    fi
    git clone -q "$cache" "$dir"
  fi
  [[ "$repo" != nostr://* ]] || git -C "$dir" remote set-url origin "$repo"
}

# In the clone: prints the full id of $1, or stops if main does not have it.
commit_on_main() {
  local sha
  sha=$(git rev-parse -q --verify "$1^{commit}" 2>/dev/null) || die "$1 is not on gitworkshop ($2)"
  git merge-base --is-ancestor "$sha" refs/remotes/origin/main ||
    die "$sha is not on main of $2; only what was merged there is deployed"
  echo "$sha"
}

# In the clone: the label /api/version and bug reports show for $1.
release_label() {
  local label
  label=$(git describe --tags --match 'v[0-9]*' --always "$1")
  [[ "$label" =~ ^[0-9A-Za-z.-]+$ ]] || die "unexpected release label: $label"
  echo "$label"
}

# In the clone: highest vMAJOR.MINOR.PATCH across production (vX.Y.Z) and test
# (test-vX.Y.Z) tags, or empty if none exist.
highest_version_tag() {
  local raw
  raw=$(git tag -l 'v[0-9]*.[0-9]*.[0-9]*' 'test-v[0-9]*.[0-9]*.[0-9]*')
  [[ -n "$raw" ]] || return 0
  printf '%s\n' "$raw" \
    | sed 's/^test-//' \
    | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' \
    | sort -V \
    | tail -n1 || true
}

# In the clone: true if $1 is an ancestor of either vX.Y.Z or test-vX.Y.Z ($2).
is_older_than_version() {
  local sha="$1" ver="$2"
  [[ -n "$ver" ]] || return 1
  git merge-base --is-ancestor "$sha" "refs/tags/$ver^{commit}" 2>/dev/null && return 0
  git merge-base --is-ancestor "$sha" "refs/tags/test-$ver^{commit}" 2>/dev/null && return 0
  return 1
}

# Exported inside the calling script only, so it ends with it: from then on
# gcloud, and the docker credential helper that calls it, act as cd-deployer,
# and Google logs who borrowed it.
act_as_cd_deployer() {
  [[ "${DEPLOY_AS_SELF:-}" == 1 ]] && return 0
  export CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT="$GCP_DEPLOY_SA"
}

# --project: GitHub's sign-in action sets one; a maintainer's gcloud may have none.
vm() { gcloud compute "$1" "${@:2}" --project="$GCP_PROJECT" --zone="$ZONE" --tunnel-through-iap --quiet --strict-host-key-checking=no; }

retry() {
  local attempt
  for attempt in 1 2 3; do
    "$@" && return 0
    echo "$PROG: $1 $2 failed (attempt $attempt of 3)" >&2
    [[ $attempt -lt 3 ]] && sleep $((attempt * RETRY_SLEEP))
  done
  return 1
}

# Retries: OS Login has refused a fresh key for a few
# seconds after it was registered.
check_vm_login() {
  retry vm ssh "$VM" --command true || die "could not log in to $VM over IAP; the server is untouched"
}

# Retried only when ssh failed (255) before the VM printed the marker. Any
# other code is deploy-roll.sh's own result, a completed rollback included, and
# running it again would take a second backup and swap. ssh also returns 255
# when the tunnel drops mid-run, which is why the marker decides, not the code.
# Exits 4 when every attempt failed before the marker: the server is untouched.
roll_vm() {
  local sha="$1" label="$2" attempt status log marker="autodrafter-roll-started-$sha"
  say "backing up, migrating and rolling $VM to $sha"
  log=$(mktemp "${TMPDIR:-/tmp}/roll.XXXXXXXX")
  for attempt in 1 2 3; do
    status=0
    vm ssh "$VM" --command "echo $marker; sudo flock /opt/autodrafter/.deploy.lock bash /opt/autodrafter/scripts/deploy-roll.sh $sha $label" |
      tee "$log" || status=${PIPESTATUS[0]}
    [[ $status -eq 255 ]] || break
    if grep -q "^$marker" "$log"; then
      rm -f -- "$log"
      die "the connection to $VM dropped after deploy-roll.sh may have started; check the VM (its containers, /opt/autodrafter) before running this again"
    fi
    echo "$PROG: ssh to $VM failed before the deploy could start (attempt $attempt of 3)" >&2
    [[ $attempt -lt 3 ]] && sleep $((attempt * RETRY_SLEEP))
  done
  rm -f -- "$log"
  if [[ $status -eq 255 ]]; then
    echo "$PROG: could not reach $VM to start deploy-roll.sh; the server is untouched" >&2
    exit 4
  fi
  [[ $status -eq 0 ]] || die "deploy-roll.sh on $VM ended with $status; see its output above (it rolls back by itself)"
  say "$VM now runs $sha ($label)"
}
