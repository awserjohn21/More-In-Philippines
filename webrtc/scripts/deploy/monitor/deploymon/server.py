"""Polls every source on a timer and serves the page and /api/state."""

import json
import logging
import os
import threading
import time as clock
from datetime import datetime, time, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo

from . import sources
from .audit import AuditClient, who_deployed
from .estimate import Estimator
from .history import History
from .journal import parse_runs
from .status import Snapshot, build_state, sha_from_label

log = logging.getLogger("deploy-monitor")
STATIC = Path(__file__).resolve().parent.parent / "static"
# A production deploy builds nothing, so it borrows cd-deployer minutes before
# the version changes; a by-hand test deploy builds first, which takes longer.
AUDIT_WINDOW = {"production": timedelta(minutes=30), "test": timedelta(minutes=90)}


def env(name, default):
    return os.environ.get(name) or default


class Config:
    def __init__(self):
        self.port = int(env("MONITOR_PORT", "8787"))
        self.repo = env("REPO_URL", "nostr://npub10s66qv7qjlrvpscqt87nguln2ug69d39j2qnk74agkgz07dswhvs0hw08v/"
                                    "relay.ngit.dev/MoreInLaw-Online")
        self.repo_web = env("REPO_WEB", "https://gitworkshop.dev/npub10s66qv7qjlrvpscqt87nguln2ug69d39j2qnk74agkgz07dswhvs0hw08v/"
                                        "relay.ngit.dev/MoreInLaw-Online")
        self.test_url = env("TEST_URL", "https://34-82-219-36.sslip.io")
        self.prod_url = env("PROD_URL", "https://morein.ph")
        self.unit = env("AUTODEPLOY_UNIT", "autodeploy.service")
        self.poll_secs = int(env("POLL_SECS", "30"))
        self.ci_poll_secs = int(env("CI_POLL_SECS", "60"))
        self.data = Path(env("DATA_DIR", "/data"))
        self.tz = ZoneInfo(env("TZ", "Asia/Manila"))
        shutdown = env("SHUTDOWN_AT", "17:04")
        self.shutdown_at = time.fromisoformat(shutdown) if shutdown != "none" else None
        self.coordinator = env("CI_COORDINATOR", "npub13u08yw72cu3lr7404ev73smjadvwhwf7pc8yuvfpgufwfdhyy99q2wafl5")
        self.workflow = env("CI_WORKFLOW", ".ngit/act/workflows/ci.yml")
        self.audit_key = Path(env("AUDIT_KEY_FILE", "/secrets/deploy-monitor.json"))
        self.gcp_project = env("GCP_PROJECT", "white-list-504802-c8")
        self.deploy_sa = env("DEPLOY_SA", "cd-deployer@white-list-504802-c8.iam.gserviceaccount.com")


class CiWatcher(threading.Thread):
    """`ngit ci status` asks relays and takes up to a minute, so it runs on its
    own clock; a concluded result never changes and is kept."""

    def __init__(self, repo, interval):
        super().__init__(daemon=True)
        self.repo = repo
        self.interval = interval
        self.sha = None
        self.results = {}
        self.error = None
        self.wake = threading.Event()

    def watch(self, sha):
        if sha != self.sha:
            self.sha = sha
            self.wake.set()

    def get(self, sha):
        return self.results.get(sha)

    def run(self):
        while True:
            sha = self.sha
            cached = self.results.get(sha)
            if sha and not (cached and cached.state not in ("none", "running", "unknown")):
                try:
                    self.results[sha] = self.repo.ci_status(sha)
                    self.error = None
                except Exception as e:  # shown on the page, retried next round
                    self.error = f"ngit ci status: {e}"
                    log.warning(self.error)
            self.wake.wait(self.interval)
            self.wake.clear()


class Monitor:
    def __init__(self, cfg):
        self.cfg = cfg
        cfg.data.mkdir(parents=True, exist_ok=True)
        self.history = History(cfg.data / "history.json")
        self.repo = sources.Repo(cfg.data / "repo", cfg.repo)
        self.ci = CiWatcher(self.repo, cfg.ci_poll_secs)
        self.state = {"warnings": [{"level": "info", "text": "Starting up; the first check is running."}]}
        self.head = None
        self.runs = []
        self.audit_cache = {}
        self.audit = None
        if cfg.audit_key.is_file():
            try:
                self.audit = AuditClient(cfg.audit_key, cfg.gcp_project, cfg.deploy_sa)
                log.info("audit log: on")
            except Exception as e:
                log.warning("audit log: key unreadable (%s); off", e)

    def who(self, env):
        cur = self.history.current(env)
        if not self.audit or not cur or not cur["changed_at"]:
            return None
        key = (env, cur["version"], cur["changed_at"].isoformat())
        if key not in self.audit_cache:
            window = AUDIT_WINDOW[env]
            since = (cur["last_seen_before"] or cur["changed_at"]) - window
            imps = self.audit.impersonations(since)
            self.audit_cache[key] = who_deployed(imps, cur["changed_at"], cur["last_seen_before"], window)
        return self.audit_cache[key]

    def poll(self):
        cfg, errors = self.cfg, []
        now = datetime.now(cfg.tz)
        servers = {"test": sources.read_server(cfg.test_url), "production": sources.read_server(cfg.prod_url)}
        for name, srv in servers.items():
            self.history.observe_server(name, srv["version"], now)

        try:
            self.head = self.repo.head() or self.head
            self.repo.ensure(self.head)
        except Exception as e:
            errors.append(f"gitworkshop: {e}")
        self.ci.watch(self.head)
        ci = self.ci.get(self.head)
        if self.ci.error:
            errors.append(self.ci.error)
        if self.head and ci:
            self.history.observe_ci(self.head, ci.state, now)

        try:
            self.runs = parse_runs(sources.read_journal(cfg.unit))
        except Exception as e:
            errors.append(f"journal: {e}")

        shas = {self.head, *(r.sha for r in self.runs[-60:])}
        for srv in servers.values():
            shas.add(sha_from_label(srv["version"]))
        commits = {}
        for short in filter(None, shas):
            try:
                full = self.repo.resolve(short)
                if full:
                    commits[full] = self.repo.commit(full)
            except Exception:  # a commit from before the move is not in the repository
                pass

        def full_of(env):
            short = sha_from_label(servers[env]["version"])
            return next((s for s in commits if short and s.startswith(short)), None)

        test_sha, prod_sha = full_of("test"), full_of("production")
        counts = {}
        if test_sha and self.head:
            counts["test_behind_main"] = self.repo.count(test_sha, self.head)
        if test_sha and prod_sha:
            counts["production_behind_test"] = self.repo.count(prod_sha, test_sha)

        audit = {}
        for name in ("test", "production"):
            try:
                names = self.who(name)
                if names is not None:
                    audit[name] = names
            except Exception as e:
                errors.append(f"audit log: {e}")

        trigger = (f"ngit ci trigger --workflow {cfg.workflow} --ref refs/heads/main {cfg.coordinator} "
                   f"{self.head[:8]}") if self.head else None
        snap = Snapshot(
            now=now, main_sha=self.head, commits=commits, ci=ci, runs=self.runs, servers=servers,
            history=self.history, counts=counts, audit=audit, shutdown_at=cfg.shutdown_at, tz=cfg.tz,
            repo_web=cfg.repo_web, ci_trigger=trigger,
            meta={"errors": errors, "audit_log": self.audit is not None, "poll_secs": cfg.poll_secs,
                  "shutdown_at": cfg.shutdown_at.strftime("%H:%M") if cfg.shutdown_at else None},
        )
        self.state = build_state(snap, Estimator(self.runs, self.history.ci_durations()))
        self.history.save()

    def loop(self):
        while True:
            started = clock.monotonic()
            try:
                self.poll()
            except Exception:  # the page keeps the last good state
                log.exception("poll failed")
            clock.sleep(max(self.cfg.poll_secs - (clock.monotonic() - started), 1))


def handler_for(monitor):
    class Handler(BaseHTTPRequestHandler):
        def send(self, code, body, ctype):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            path = self.path.split("?")[0]
            if path in ("/", "/index.html"):
                self.send(200, (STATIC / "index.html").read_bytes(), "text/html; charset=utf-8")
            elif path == "/api/state":
                self.send(200, json.dumps(monitor.state).encode(), "application/json")
            elif path == "/healthz":
                self.send(200, b"ok\n", "text/plain")
            else:
                self.send(404, b"not found\n", "text/plain")

        def log_message(self, *args):
            pass

    return Handler


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    cfg = Config()
    monitor = Monitor(cfg)
    monitor.ci.start()
    threading.Thread(target=monitor.loop, daemon=True).start()
    log.info("listening on :%d", cfg.port)
    ThreadingHTTPServer(("0.0.0.0", cfg.port), handler_for(monitor)).serve_forever()


if __name__ == "__main__":
    main()
