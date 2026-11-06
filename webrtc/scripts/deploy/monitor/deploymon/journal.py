"""Turns autodeploy.service's journal into one Run per timer firing, and
autodeploy-manual.service's into one per Deploy button press.

The patterns follow the messages of auto-deploy-test.sh, manual-deploy-test.sh,
deploy-test.sh, deploy-lib.sh and deploy-roll.sh; a message they stop printing
only makes the page vaguer, never wrong, because unmatched lines are ignored.
"""

import re
from dataclasses import dataclass, field
from datetime import datetime, timezone

PHASES = ("prepare", "build", "push", "copy", "roll")

_BY_HAND = re.compile(r"^==> deploying ([0-9a-f]{40}) by hand for (.*)$")
_PHASE_PATTERNS = (
    ("prepare", re.compile(r"^==> new commit on main: ([0-9a-f]{40})$")),
    ("prepare", _BY_HAND),
    ("build", re.compile(r"^==> building the four images")),
    ("push", re.compile(r"^==> pushing them to ")),
    ("copy", re.compile(r"^==> copying the deploy files to ")),
    ("roll", re.compile(r"^==> backing up, migrating and rolling ")),
)
_LABEL = re.compile(r"^==> release label: (\S+)$")
_DEPLOYED = re.compile(r"^==> deployed ([0-9a-f]{40})$")
_WAITING_CI = re.compile(r"has no green CI result yet")
_RETRYING = re.compile(r"^auto-deploy-test: .*failed before the server was touched \(try \d+ of \d+\); the next run")
_GAVE_UP = re.compile(r"^auto-deploy-test: .*; gave up")
_FAILED = re.compile(r"^(auto|manual)-deploy-test: ")
_SKIPPED = re.compile(r"a run is still going; skipped")


def _unit_patterns(unit):
    u = re.escape(unit)
    return {
        "killed": re.compile(rf"^{u}: Main process exited, code=killed"),
        "starting": re.compile(rf"^Starting {u}"),
        "ended": re.compile(rf"^(Finished {u}|{u}: Failed with result)"),
        # systemd's "Consumed … CPU time" follows "Finished", and a shutdown adds
        # "Stopped" after "Failed"; read as messages they would open a run that never ends.
        "bookkeeping": re.compile(rf"^({u}: (Consumed|Deactivated|Scheduled)|Stopp(ing|ed) {u})"),
    }


@dataclass
class Step:
    at: datetime
    key: str
    text: str


@dataclass
class Run:
    started: datetime
    ended: datetime | None = None
    sha: str | None = None
    label: str | None = None
    steps: list[Step] = field(default_factory=list)
    outcome: str | None = None
    error: str | None = None
    finished: datetime | None = None
    killed: bool = False
    failed_exit: bool = False
    # Who pressed Deploy, for a run of autodeploy-manual.service; None for the timer's.
    by: str | None = None

    def phases(self):
        seen, out = set(), []
        for s in self.steps:
            if s.key in PHASES and s.key not in seen:
                seen.add(s.key)
                out.append(s)
        return out

    def phase_start(self, key):
        return next((s.at for s in self.phases() if s.key == key), None)

    def current_phase(self):
        phases = self.phases()
        return phases[-1].key if phases else None

    def last_text(self):
        return self.steps[-1].text if self.steps else None


def _message(record):
    msg = record.get("MESSAGE", "")
    if isinstance(msg, list):
        msg = bytes(msg).decode("utf-8", "replace")
    return msg or ""


def _when(record):
    return datetime.fromtimestamp(int(record["__REALTIME_TIMESTAMP"]) / 1_000_000, tz=timezone.utc)


def _settle(run):
    if run.outcome is None:
        if run.ended is None:
            run.outcome = "running"
        elif run.killed:
            run.outcome = "killed"
        elif run.failed_exit:
            run.outcome = "failed"
        elif run.sha is None:
            run.outcome = "idle"
        else:
            run.outcome = "unknown"
    elif run.killed and run.outcome not in ("deployed",):
        run.outcome = "killed"


def parse_runs(records, unit="autodeploy.service"):
    p = _unit_patterns(unit)
    runs = []
    run = None
    for record in records:
        if "__REALTIME_TIMESTAMP" not in record:
            continue
        msg = _message(record)
        when = _when(record)
        if p["starting"].search(msg):
            if run is not None:
                _settle(run)
            run = Run(started=when)
            runs.append(run)
            continue
        if p["bookkeeping"].search(msg):
            continue
        if run is None:
            run = Run(started=when)
            runs.append(run)

        if p["ended"].search(msg):
            run.ended = when
            run.failed_exit = msg.startswith(f"{unit}: Failed")
            _settle(run)
            run = None
            continue
        if p["killed"].search(msg):
            run.killed = True
            continue

        for key, pattern in _PHASE_PATTERNS:
            m = pattern.search(msg)
            if m:
                if key == "prepare":
                    run.sha = m.group(1)
                    if pattern is _BY_HAND:
                        run.by = m.group(2)
                run.steps.append(Step(when, key, msg))
                break
        else:
            if m := _LABEL.search(msg):
                run.label = m.group(1)
            elif m := _DEPLOYED.search(msg):
                run.outcome = "deployed"
                run.finished = when
            elif _WAITING_CI.search(msg):
                run.outcome = "waiting-ci"
            elif _SKIPPED.search(msg):
                run.outcome = "skipped"
            elif _RETRYING.search(msg):
                run.outcome, run.error = "retrying", msg
            elif _GAVE_UP.search(msg):
                run.outcome, run.error = "gave-up", msg
            elif _FAILED.search(msg):
                run.outcome = "failed"
                run.error = run.error or msg
            elif msg.startswith("deploy-test: ") or msg.startswith("rollback: "):
                run.error = msg
            elif msg.startswith("==> "):
                run.steps.append(Step(when, "info", msg))
    if run is not None:
        _settle(run)
    return runs
