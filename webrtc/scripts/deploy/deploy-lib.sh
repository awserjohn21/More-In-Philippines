# shellcheck shell=bash
#
# What the maintainer deploy scripts in this folder share: their settings,
# the sign-in check, the clone of gitworkshop and the calls to the VM, so a
# fix to one (such as naming the Google Cloud project) reaches them all.
# Sourced, never run.
#
# Settings, with the defaults of ci.yaml's deploy job: AR_HOST, GCP_DEPLOY_SA,
# GCP_PROJECT, VM_NAME, VM_ZONE. DEPLOY_AS_SELF=1 when gcloud is already
# signed in as the deploy account (the mini PC's test-deployer key).
# GITWORKSHOP_CACHE: a folder for a mirror of gitworkshop reused between runs.

TEAM_REPO="nostr://npub10s66qv7qjlrvpscqt87nguln2ug69d39j2qnk74agkgz07dswhvs0hw08v/relay.ngit.dev/More-In-Law---Online"
AR_HOST="${AR_HOST:-asia-southeast1-docker.pkg.dev/white-list-504802-c8/autodrafter-video-test}"
GCP_DEPLOY_SA="${GCP_DEPLOY_SA:-cd-deployer@white-list-504802-c8.iam.gserviceaccount.com}"
GCP_PROJECT="${GCP_PROJECT:-white-list-504802-c8}"
VM="${VM_NAME:-autodrafter-video-test}"
ZONE="${VM_ZONE:-us-west1-b}"
RETRY_SLEEP="${DEPLOY_RETRY_SLEEP:-20}"
PROG="$(basename "$0" .sh)"

die() { echo "$PROG: $*" >&2; exit 1; }
say() { echo "==> $*"; }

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

# Retries as ci.yaml's job does: OS Login has refused a fresh key for a few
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
