"""The side-effecting half: git, ngit, journalctl, the servers, the audit log.

Each fetch fails on its own: a dead relay or server leaves that part of the
page stale or empty, never the whole page.
"""

import json
import re
import subprocess
import time
import urllib.request
from pathlib import Path

from .ci import parse_ci

JOURNAL_PATTERN = r"^(==>|deploy-test:|auto-deploy-test:|manual-deploy-test:)|autodeploy(-manual)?\.service"


def _run(args, cwd=None, timeout=60):
    return subprocess.run(args, cwd=cwd, capture_output=True, text=True, timeout=timeout, check=True).stdout


def https_url_of(nostr_url):
    # Same mapping as deploy-lib.sh's git_url_of: `git clone nostr://` has hung.
    m = re.match(r"^nostr://([^/]+)/([^/]+)/(.+)$", nostr_url)
    return f"https://{m.group(2)}/{m.group(1)}/{m.group(3)}.git" if m else nostr_url


def read_journal(unit, since="-14d"):
    try:
        out = _run(["journalctl", "-u", unit, "--since", since, "-o", "json", "--no-pager",
                    "--output-fields=MESSAGE,SYSLOG_IDENTIFIER", "-g", JOURNAL_PATTERN], timeout=30)
    except subprocess.CalledProcessError as e:
        # With -g, "nothing matched" is exit 1 and silence, not an error.
        if e.returncode == 1 and not (e.stdout or "").strip() and not (e.stderr or "").strip():
            return []
        raise
    records = []
    for line in out.splitlines():
        try:
            records.append(json.loads(line))
        except ValueError:
            continue
    return records


def _get_json(url, timeout=10):
    req = urllib.request.Request(url, headers={"User-Agent": "deploy-monitor"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def ls_remote_head(https_url):
    out = _run(["git", "ls-remote", https_url, "refs/heads/main"], timeout=30)
    sha = out.split("\t")[0].strip()
    return sha if re.fullmatch(r"[0-9a-f]{40}", sha) else None


def components_of(status):
    """A server's health-check parts from its /backend/api/status, as the Health tab shows them."""
    parts = (status or {}).get("components")
    if not isinstance(parts, list):
        return None
    keep = ("key", "name", "status", "latencyMs", "uptimePercent", "detail")
    return [{**{k: c.get(k) for k in keep},
             "days": [{k: d.get(k) for k in ("date", "up", "degraded", "down")} for d in c.get("days") or []]}
            for c in parts]


def read_server(base_url):
    out = {"url": base_url, "version": None, "overall": None, "components": None, "error": None}
    try:
        out["version"] = _get_json(f"{base_url}/backend/api/version").get("version")
    except Exception as e:  # any failure means "not answering"
        out["error"] = str(e) or type(e).__name__
        return out
    try:
        status = _get_json(f"{base_url}/backend/api/status")
        out["overall"] = status.get("overall")
        out["components"] = components_of(status)
    except Exception:  # the version alone is enough
        pass
    return out


def _clear_git_locks(repo_path, max_age=0):
    """Remove leftover git lock files from an interrupted container stop/crash."""
    git_dir = Path(repo_path) / ".git"
    if not git_dir.is_dir():
        return
    now = time.time()
    for name in ("shallow.lock", "index.lock", "HEAD.lock", "config.lock"):
        lock = git_dir / name
        try:
            if lock.is_file() and (max_age <= 0 or now - lock.stat().st_mtime >= max_age):
                lock.unlink(missing_ok=True)
        except OSError:
            pass


class Shallow:
    """Files at single commits, fetched one commit deep without the other files' contents. A run's
    workflow then takes seconds; a full clone of Offline took many minutes over this link."""

    def __init__(self, path, https_url):
        self.path = Path(path)
        self.https_url = https_url
        _clear_git_locks(self.path, max_age=0)

    def git(self, *args, timeout=60):
        return _run(["git", "-C", str(self.path), *args], timeout=timeout)

    def show(self, sha, file):
        if not (self.path / ".git").is_dir():
            self.path.mkdir(parents=True, exist_ok=True)
            self.git("init", "-q")
            self.git("remote", "add", "origin", self.https_url)
        # Always fetch: in a partial clone, asking for a missing commit makes git fetch it on demand, and
        # that hung here. The caller keeps what it read, so each commit is fetched once per start.
        _clear_git_locks(self.path, max_age=300)
        self.git("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", sha, timeout=120)
        return self.git("show", f"{sha}:{file}", timeout=120)


class Repo:
    """A no-checkout clone of gitworkshop's main, for commit details and for
    `ngit ci status`, which finds the repository through origin's nostr URL."""

    def __init__(self, path, nostr_url):
        self.path = Path(path)
        self.nostr_url = nostr_url
        self.https_url = https_url_of(nostr_url)
        _clear_git_locks(self.path, max_age=0)

    def git(self, *args, timeout=60):
        return _run(["git", "-C", str(self.path), *args], timeout=timeout)

    def head(self):
        return ls_remote_head(self.https_url)

    def ensure(self, sha):
        if not (self.path / ".git").is_dir():
            self.path.parent.mkdir(parents=True, exist_ok=True)
            _run(["git", "clone", "-q", "--no-checkout", self.https_url, str(self.path)], timeout=600)
            self.git("remote", "set-url", "origin", self.nostr_url)
        if sha and not self.has(sha):
            self.git("fetch", "-q", self.https_url, "+refs/heads/*:refs/remotes/origin/*", "+refs/tags/*:refs/tags/*",
                     timeout=600)

    def has(self, sha):
        try:
            self.git("cat-file", "-e", f"{sha}^{{commit}}")
            return True
        except subprocess.CalledProcessError:
            return False

    def fetch_tags(self):
        if (self.path / ".git").is_dir():
            self.git("fetch", "-q", self.https_url, "+refs/tags/*:refs/tags/*", timeout=120)

    def resolve(self, short):
        try:
            return self.git("rev-parse", "-q", "--verify", f"{short}^{{commit}}").strip()
        except subprocess.CalledProcessError:
            return None

    def commit(self, sha):
        out = self.git("log", "-1", "--format=%H%x00%s%x00%an%x00%cI", sha)
        full, subject, author, date = out.rstrip("\n").split("\x00")
        return {"sha": full, "subject": subject, "author": author, "date": date}

    def count(self, older, newer):
        try:
            return int(self.git("rev-list", "--count", f"{older}..{newer}").strip())
        except (subprocess.CalledProcessError, ValueError):
            return None

    def ci_status(self, sha):
        out = _run(["ngit", "ci", "status", sha, "--json", "--log-tail", "none"], cwd=self.path, timeout=180)
        return parse_ci(json.loads(out))
