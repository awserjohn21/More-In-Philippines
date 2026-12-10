"""Combines one poll's facts into the state the page renders."""

import re
from dataclasses import dataclass, field
from datetime import datetime, time, timedelta, tzinfo

from .board import author_name
from .ci import CiStatus
from .estimate import Estimator
from .history import History
from .journal import PHASES

PHASE_LABELS = {
    "prepare": "Cloning and checking CI",
    "build": "Building the four images",
    "push": "Pushing the images",
    "copy": "Copying the deploy files",
    "roll": "Backup, migrate, roll and health check",
}
# Where auto-deploy-test.sh keeps the last commit it handled (AUTODEPLOY_STATE).
AUTODEPLOY_RECORD = "/home/autodeploy/.local/state/autodeploy/deployed"
FINAL_FAILURES = ("failed", "gave-up")


@dataclass
class Snapshot:
    now: datetime
    main_sha: str | None
    commits: dict
    ci: CiStatus | None
    runs: list
    servers: dict
    history: History
    counts: dict
    audit: dict
    shutdown_at: time | None
    tz: tzinfo
    repo_web: str | None = None
    ci_trigger: str | None = None
    timer_silent_secs: int = 15 * 60
    ci_stall_secs: int = 10 * 60
    meta: dict = field(default_factory=dict)
    names: dict = field(default_factory=dict)
    # Deploy button presses (autodeploy-manual.service), kept apart from `runs` so
    # the timer's own health ("has not checked since") is judged on the timer alone.
    manual_runs: list = field(default_factory=list)
    # Plain release/test version labels (e.g. "v0.9.7") resolved to full commit SHAs.
    tag_shas: dict = field(default_factory=dict)
    releases: dict = field(default_factory=dict)


def sha_from_label(label):
    if not label:
        return None
    if m := re.search(r"-g([0-9a-f]{7,40})$", label):
        return m.group(1)
    if re.fullmatch(r"[0-9a-f]{7,40}", label):
        return label
    return None


def _full(short, commits):
    if not short:
        return None
    return next((sha for sha in commits if sha.startswith(short)), short)


def _commit_of(label, commits, tag_shas):
    short = sha_from_label(label)
    if short:
        return _full(short, commits)
    if label and label in tag_shas:
        return _full(tag_shas[label], commits)
    return None


def _clock(dt, tz):
    local = dt.astimezone(tz)
    return local.strftime("%I:%M %p").lstrip("0")


class _Builder:
    def __init__(self, snap: Snapshot, est: Estimator):
        self.s = snap
        self.est = est
        self.warnings = []
        runs = snap.runs
        self.last_run = runs[-1] if runs else None
        self.active = self.last_run if self.last_run and self.last_run.outcome == "running" else None
        self.completed = [r for r in runs if r.ended is not None]
        self.ci = snap.ci or CiStatus("unknown")
        # Each timer run on a new commit clones and asks ngit before deciding;
        # until it gets past that with green CI it is a check, not a deploy.
        a = self.active
        self.deploying = a if a and a.sha and (a.current_phase() != "prepare" or self.ci.deployable) else None
        self.by_hand = next((r for r in reversed(snap.manual_runs) if r.outcome == "running" and r.sha), None)

    def loc(self, dt):
        return dt.astimezone(self.s.tz).isoformat() if dt else None

    def warn(self, level, text):
        self.warnings.append({"level": level, "text": text})

    def commit(self, sha):
        c = self.s.commits.get(sha) if sha else None
        return {
            "sha": sha,
            "short": sha[:8] if sha else None,
            "subject": c.get("subject") if c else None,
            "author": author_name(c.get("author"), self.s.names) if c else None,
            "date": c.get("date") if c else None,
            "on_repo": bool(c),
        }

    def runs_for(self, sha):
        return [r for r in self.s.runs if r.sha and sha and r.sha.startswith(sha[:7])]

    def deployed_run(self, sha):
        return next((r for r in reversed(self.runs_for(sha)) if r.outcome == "deployed"), None)

    def head_was_pushed_before(self, when):
        c = self.s.commits.get(self.s.main_sha) or {}
        try:
            return datetime.fromisoformat(c["date"]) < when
        except (KeyError, TypeError, ValueError):
            return False

    def ci_elapsed(self):
        started = self.s.history.ci_started(self.s.main_sha)
        return (self.s.now - started).total_seconds() if started else 0

    def last_check_ended(self):
        return self.completed[-1].ended if self.completed else None

    def eta(self, remaining):
        if remaining is None:
            return None
        finish = self.s.now + timedelta(seconds=remaining.secs)
        return {"finish_at": self.loc(finish), "secs": round(remaining.secs), "overdue": remaining.overdue,
                "learned": self.est.learned, "_finish": finish}

    def held_by_hand(self, test_full):
        """The Deploy button's run that put the test server on what it runs now, unless the timer deployed since."""
        if not test_full:
            return None
        manual = next((r for r in reversed(self.s.manual_runs) if r.outcome == "deployed" and r.finished), None)
        if not manual or not manual.sha.startswith(test_full[:7]):
            return None
        timer = [r.finished for r in self.s.runs if r.outcome == "deployed" and r.finished]
        return manual if not timer or manual.finished > max(timer) else None

    def test_status(self, test_full):
        s, ci, head = self.s, self.ci, self.s.main_sha
        srv = s.servers["test"]
        if srv.get("version") is None:
            return "unreachable", "Not answering", "error"
        if self.deploying:
            phase = self.deploying.current_phase() or "prepare"
            return "deploying", f"Deploying {self.deploying.sha[:8]}: {PHASE_LABELS[phase]}", "info"
        if self.by_hand:
            phase = self.by_hand.current_phase() or "prepare"
            return "deploying", f"Deploying {self.by_hand.sha[:8]} by hand: {PHASE_LABELS[phase]}", "info"
        if head and test_full and head.startswith(test_full[:7]):
            return "up-to-date", "Up to date with main", "ok"
        if ci.state in ("none", "running", "unknown"):
            return "waiting-ci", {"none": "Waiting for CI to start", "running": "Waiting for CI",
                                  "unknown": "Waiting: CI result unknown"}[ci.state], "info"
        if ci.state != "success":
            return "ci-failed", "Not deploying: CI failed", "error"
        if not ci.trusted:
            return "ci-untrusted", "Not deploying: CI green but not maintainer-directed", "warn"
        held = self.held_by_hand(test_full)
        if held:
            # A deliberate step back looks exactly like "stuck"; its sudo rm advice would undo it.
            return "held", f"Set by hand to {held.sha[:8]}; the next new commit on main replaces it", "info"
        tried = [r for r in self.runs_for(head) if r.outcome not in ("idle", "running")]
        last_tried = tried[-1] if tried else None
        if last_tried and last_tried.outcome in FINAL_FAILURES:
            return "deploy-failed", "Deploy failed; will not retry this commit", "error"
        if last_tried and last_tried.outcome == "retrying":
            return "retrying", "Deploy failed before touching the server; retrying", "warn"
        last = self.last_run
        if last and last.outcome == "idle" and self.head_was_pushed_before(last.started):
            return "stuck", "Stuck: the auto deploy considers this commit done", "error"
        return "behind", "Deploys at the next check", "info"

    def server(self, env, status, deployed_at, exact, deployed_by, sha):
        srv = self.s.servers[env]
        info = self.commit(sha)
        if sha and not info["on_repo"]:
            info["short"] = sha[:8]
        key, label, level = status
        return {
            "url": srv.get("url"),
            "version": srv.get("version"),
            **info,
            "status": {"key": key, "label": label, "level": level},
            "deployed_at": self.loc(deployed_at),
            "deployed_at_exact": exact,
            "deployed_by": deployed_by,
            "error": srv.get("error"),
        }

    def who_by_hand(self, env):
        names = self.s.audit.get(env)
        return ", ".join(names) if names else "a maintainer, by hand"

    def build_test(self):
        srv = self.s.servers["test"]
        test_full = _commit_of(srv.get("version"), self.s.commits, self.s.tag_shas)
        status = self.test_status(test_full)
        run = self.deployed_run(test_full) if test_full else None
        # A redeploy of the same commit leaves the version unchanged, so history never sees it:
        # only the Deploy button's own run can move the card's time.
        manual = next((r for r in reversed(self.s.manual_runs) if r.outcome == "deployed" and r.finished
                       and test_full and r.sha.startswith(test_full[:7])), None)
        cur = self.s.history.current("test")
        if manual and (not run or manual.finished > run.finished):
            out = self.server("test", status, manual.finished, True, f"by hand, for {manual.by or 'a maintainer'}", test_full)
        elif run:
            author = author_name((self.s.commits.get(run.sha) or {}).get("author"), self.s.names)
            by = "auto deploy (test-deployer)" + (f", merged by {author}" if author else "")
            out = self.server("test", status, run.finished, True, by, test_full)
        elif cur and cur["version"] == srv.get("version") and cur["changed_at"]:
            out = self.server("test", status, cur["changed_at"], False, self.who_by_hand("test"), test_full)
        else:
            out = self.server("test", status, None, False, "unknown (before monitoring started)", test_full)
        out["behind_main"] = self.s.counts.get("test_behind_main")
        if status[0] == "unreachable":
            self.warn("error", f"The test server did not answer: {srv.get('error') or 'no version'}")
        return out, test_full

    def build_production(self, test_full):
        srv = self.s.servers["production"]
        prod_full = _commit_of(srv.get("version"), self.s.commits, self.s.tag_shas)
        cur = self.s.history.current("production")
        if srv.get("version") is None:
            status = ("unreachable", "Not answering", "error")
            self.warn("error", f"The production server did not answer: {srv.get('error') or 'no version'}")
        else:
            status = ("live", "Live", "ok")
        if cur and cur["version"] == srv.get("version") and cur["changed_at"]:
            out = self.server("production", status, cur["changed_at"], False, self.who_by_hand("production"),
                              prod_full)
        else:
            out = self.server("production", status, None, False, "unknown (before monitoring started)", prod_full)
        out["behind_test"] = self.s.counts.get("production_behind_test")
        out["same_as_test"] = bool(prod_full and test_full and prod_full[:7] == test_full[:7])
        return out

    def pipeline(self, test_key):
        est, now = self.est, self.s.now
        remaining = None
        if self.deploying:
            state = "deploying"
            remaining = est.deploy_remaining(self.deploying, now)
        elif test_key == "waiting-ci":
            state = "waiting-ci"
            remaining = est.waiting_remaining(self.ci_elapsed(), self.last_check_ended(), now)
        elif test_key == "behind":
            state = "waiting-check"
            remaining = est.waiting_remaining(est.ci_secs, self.last_check_ended(), now)
        elif test_key == "up-to-date":
            state = "idle"
        else:
            state = test_key

        run = self.deploying
        current = run.current_phase() if run else None
        phases = []
        for key in PHASES:
            if run is None:
                ph_state = "todo"
            elif key == current:
                ph_state = "current"
            elif run.phase_start(key):
                ph_state = "done"
            else:
                ph_state = "todo"
            phases.append({"key": key, "label": PHASE_LABELS[key], "state": ph_state,
                           "started": self.loc(run.phase_start(key)) if run else None,
                           "typical_secs": round(est.phase_secs[key])})
        last = self.last_run
        last_ended = self.last_check_ended()
        eta = self.eta(remaining)
        return {
            "state": state,
            "sha": run.sha if run else None,
            "phase": current,
            "phases": phases,
            "step_text": (run.last_text() or "").removeprefix("==> ") if run else None,
            "run_started": self.loc(run.started) if run else None,
            "eta": eta,
            "last_check": self.loc(last.started) if last else None,
            "last_check_outcome": last.outcome if last else None,
            "next_check": self.loc(last_ended + timedelta(minutes=5)) if last_ended and not self.active else None,
            "typical": {"ci_secs": round(est.ci_secs), "deploy_secs": round(est.deploy_secs),
                        "learned": est.learned},
        }

    def steps(self, run, end):
        """Each deploy step with its start and length; a deploy that failed stopped on its last one."""
        phases = run.phases()
        out = []
        for i, p in enumerate(phases):
            nxt = phases[i + 1].at if i + 1 < len(phases) else end
            last_failed = i == len(phases) - 1 and run.outcome in FINAL_FAILURES + ("killed", "retrying")
            out.append({"label": PHASE_LABELS[p.key], "started": self.loc(p.at),
                        "secs": round((nxt - p.at).total_seconds()) if nxt else None, "state": "failed" if last_failed else "done"})
        return out

    def deploys(self):
        out = []
        for r in [*self.s.runs, *self.s.manual_runs]:
            if r.outcome in ("deployed", "failed", "gave-up", "killed", "retrying") and r.sha:
                end = r.finished or r.ended
                begin = r.phase_start("prepare") or r.started
                out.append({
                    "env": "test", "sha": r.sha, "short": r.sha[:8], "label": r.label,
                    "subject": (self.s.commits.get(r.sha) or {}).get("subject"),
                    "author": author_name((self.s.commits.get(r.sha) or {}).get("author"), self.s.names),
                    "at": end, "duration_secs": round((end - begin).total_seconds()) if end else None,
                    "result": r.outcome, "by": f"by hand, for {r.by}" if r.by else "auto deploy",
                    "error": r.error, "steps": self.steps(r, end),
                })
        auto_shas = {d["sha"][:7] for d in out if d["result"] == "deployed"}
        for env in ("test", "production"):
            for c in self.s.history.changes(env):
                full = _commit_of(c["version"], self.s.commits, self.s.tag_shas)
                if env == "test" and full and full[:7] in auto_shas:
                    continue
                out.append({
                    "env": env, "sha": full, "short": full[:8] if full else None, "label": c["version"],
                    "subject": (self.s.commits.get(full) or {}).get("subject"),
                    "author": author_name((self.s.commits.get(full) or {}).get("author"), self.s.names),
                    "at": c["changed_at"], "duration_secs": None, "result": "seen",
                    "by": self.who_by_hand(env), "error": None,
                })
        out.sort(key=lambda d: d["at"], reverse=True)
        for d in out:
            d["at"] = self.loc(d["at"])
        return out[:30]

    def checks(self, test, pipeline):
        s, ci, now = self.s, self.ci, self.s.now
        head = s.main_sha
        key = test["status"]["key"]
        if not s.runs:
            self.warn("warn", "No auto deploy runs found in the mini PC's journal.")
        elif not self.active and self.last_run:
            seen = self.last_run.ended or self.last_run.started
            if (now - seen).total_seconds() > s.timer_silent_secs:
                self.warn("warn", f"The auto deploy has not checked for new commits since "
                                  f"{_clock(seen, s.tz)}. Is autodeploy.timer running on the mini PC?")
        if key == "ci-failed":
            jobs = ", ".join(ci.failed_jobs) or ci.state
            self.warn("error", f"CI failed on main's newest commit ({jobs}). It will not be deployed; "
                               f"the next commit merged into main will be.")
        if key == "ci-untrusted":
            self.warn("warn", "CI is green, but not from a maintainer-directed run, so the auto deploy "
                              "will not take it.")
        first_seen = s.history.ci_first_seen(head)
        if ci.state == "none" and first_seen and (now - first_seen).total_seconds() > s.ci_stall_secs:
            hint = f" A maintainer can start it: {s.ci_trigger}" if s.ci_trigger else ""
            self.warn("warn", f"CI has not started for {head[:8]} since {_clock(first_seen, s.tz)}. "
                              f"ngit ci shows no runs.{hint}")
        if key == "stuck":
            self.warn("error", f"The auto deploy already counts {head[:8]} as handled, but the test server runs "
                               f"{test['short'] or 'something else'}. It will not try again until a new commit "
                               f"lands. To retry now, on the mini PC: sudo rm {AUTODEPLOY_RECORD}")
        if key == "deploy-failed":
            last = [r for r in self.runs_for(head) if r.outcome in FINAL_FAILURES][-1]
            self.warn("error", f"Deploying {head[:8]} failed: {last.error or last.outcome}")
        if key == "retrying":
            last = [r for r in self.runs_for(head) if r.outcome == "retrying"][-1]
            self.warn("warn", last.error or "A deploy failed before touching the server; retrying.")
        tried = [r for r in s.runs if r.outcome not in ("idle", "running", "waiting-ci", "skipped")]
        if tried and tried[-1].outcome == "killed" and not self.active and head and tried[-1].sha == head:
            k = tried[-1]
            self.warn("warn", f"The deploy of {k.sha[:8] if k.sha else 'a commit'} was stopped at "
                              f"{_clock(k.ended, s.tz)} before it finished (the mini PC shutting down does this). "
                              f"The auto deploy starts it again at its next check.")
        eta = pipeline["eta"]
        if eta and s.shutdown_at:
            finish = eta["_finish"].astimezone(s.tz)
            off = datetime.combine(finish.date(), s.shutdown_at, tzinfo=s.tz)
            if now.astimezone(s.tz) < off < finish:
                self.warn("warn", f"Expected to finish around {_clock(finish, s.tz)}, after the mini PC usually "
                                  f"shuts down ({_clock(off, s.tz)}); the deploy would be stopped part-way.")
        for env, name in (("test", "test"), ("production", "production")):
            overall = s.servers[env].get("overall")
            if overall and overall != "up":
                self.warn("info", f"The {name} server reports its status as {overall} (see its /status page).")


def build_state(snap: Snapshot, est: Estimator):
    b = _Builder(snap, est)
    test, test_full = b.build_test()
    production = b.build_production(test_full)
    pipeline = b.pipeline(test["status"]["key"])
    b.checks(test, pipeline)
    if pipeline["eta"]:
        pipeline["eta"].pop("_finish")
    main = b.commit(snap.main_sha)
    main["ci"] = {"state": b.ci.state, "jobs": b.ci.jobs, "trusted": b.ci.trusted,
                  "failed_jobs": b.ci.failed_jobs}
    return {
        "generated_at": b.loc(snap.now),
        "repo_web": snap.repo_web,
        "main": main,
        "pipeline": pipeline,
        "servers": {"test": test, "production": production},
        "deploys": b.deploys(),
        "releases": snap.releases,
        "warnings": b.warnings,
        "meta": snap.meta,
    }
