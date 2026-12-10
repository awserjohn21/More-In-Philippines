"""Which production versions are published for Standard setup firms, and which one setup:latest is.

The monitor only reads. A maintainer publishes with publish-images.sh from their own computer, so
dev-1 never holds a key to the public registry that every new firm installs from.
"""

import logging
import re
import threading
import urllib.request
from datetime import datetime, timezone

from .sources import _get_json

log = logging.getLogger(__name__)

SEMVER_TAG = re.compile(r"^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$")
SHOWN = 4
FIELDS = "%(refname:strip=2)%00%(objecttype)%00%(objectname)%00%(*objectname)%00%(subject)%00%(*subject)%00%(creatordate:iso-strict)"
MANIFEST_TYPES = ", ".join([
    "application/vnd.oci.image.index.v1+json", "application/vnd.oci.image.manifest.v1+json",
    "application/vnd.docker.distribution.manifest.list.v2+json", "application/vnd.docker.distribution.manifest.v2+json",
])


def list_versions(repo, publishable=None):
    """Every v tag in the clone, newest first. `publishable` caches the Dockerfile.setup check by
    commit, since a commit's tree never changes."""
    cache = publishable if publishable is not None else {}
    out = []
    for line in repo.git("for-each-ref", f"--format={FIELDS}", "refs/tags/v*").splitlines():
        parts = line.split("\x00")
        if len(parts) != 7 or not SEMVER_TAG.match(parts[0]):
            continue
        tag, kind, obj, peeled, subject, peeled_subject, date = parts
        sha, subject = (peeled, peeled_subject) if kind == "tag" else (obj, subject)
        if sha not in cache:
            # publish-images.sh refuses a version without it, so the page offers no command for one.
            cache[sha] = bool(repo.git("ls-tree", "--name-only", sha, "webrtc/Dockerfile.setup").strip())
        out.append({"tag": tag, "sha": sha, "subject": subject, "date": date or None,
                    "prerelease": "-" in tag, "publishable": cache[sha]})
    return sorted(out, key=_when, reverse=True)


def _when(v):
    try:
        return datetime.fromisoformat(v["date"])
    except (TypeError, ValueError):
        return datetime.min.replace(tzinfo=timezone.utc)


def _head_digest(url, tag, timeout=10):
    req = urllib.request.Request(f"{url}setup/manifests/{tag}", method="HEAD",
                                 headers={"User-Agent": "deploy-monitor", "Accept": MANIFEST_TYPES})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.headers.get("Docker-Content-Digest")


def registry_tags(url, get_json=_get_json, head_digest=_head_digest, timeout=10):
    """The setup image's tags in the public registry, read without signing in. setup:<v> is pushed
    after the four images, so it alone says the version is published."""
    data = get_json(f"{url}setup/tags/list", timeout=timeout)
    tags = set(data.get("tags") or [])
    latest = None
    if "latest" in tags:
        manifest = data.get("manifest")
        if isinstance(manifest, dict):
            # Artifact Registry's own extension: each digest with its tags, so no request per tag.
            for entry in manifest.values():
                names = entry.get("tag") or []
                if "latest" in names:
                    latest = next((t for t in names if SEMVER_TAG.match(t)), None)
                    break
        else:
            want = head_digest(url, "latest", timeout=timeout)
            for tag in sorted((t for t in tags if SEMVER_TAG.match(t)), reverse=True):
                if want and head_digest(url, tag, timeout=timeout) == want:
                    latest = tag
                    break
    return {"tags": tags, "latest": latest}


def _registry_name(url):
    return re.sub(r"^https?://|/$", "", url).replace("/v2/", "/", 1)


def merge(versions, reg, url, error=None):
    # A version made before the Standard setup can never be published, so it is left out. The
    # setup:latest row stays past the cap: it answers what new firms install right now.
    latest = reg["latest"] if reg else None
    publishable = [v for v in versions if v["publishable"]]
    shown = publishable[:SHOWN] + [v for v in publishable[SHOWN:] if v["tag"] == latest]
    # No registry answer means "unknown", never "not published": a wrong "not published" invites a needless publish.
    return {
        "versions": [{**v, "published": (v["tag"] in reg["tags"]) if reg else None,
                      "latest": bool(reg) and latest == v["tag"]} for v in shown],
        "latest": latest,
        "registry": _registry_name(url),
        "error": error,
    }


class ReleasesWatcher(threading.Thread):
    """Reads tags from the clone and the registry on its own clock. It never fetches: the poll
    thread does, so two fetches never race for the clone's ref locks."""

    def __init__(self, repo, registry_url, interval, get_json=_get_json):
        super().__init__(daemon=True)
        self.repo = repo
        self.url = registry_url
        self.interval = interval
        self.get_json = get_json
        self.versions = []
        self.publishable = {}
        self.state = merge([], None, registry_url)
        self.wake = threading.Event()

    def poll(self):
        errors = []
        try:
            self.versions = list_versions(self.repo, self.publishable)
        except Exception as e:  # the last good list stays
            errors.append(f"tags: {e}")
        reg = None
        try:
            reg = registry_tags(self.url, get_json=self.get_json)
        except Exception as e:
            errors.append(f"public registry: {e}")
        for e in errors:
            log.warning(e)
        self.state = merge(self.versions, reg, self.url, "; ".join(errors) or None)

    def run(self):
        while True:
            self.poll()
            self.wake.wait(self.interval)
            self.wake.clear()
