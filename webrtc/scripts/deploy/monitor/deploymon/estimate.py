"""How long the CI run and each deploy phase usually take, and what is left."""

from dataclasses import dataclass
from datetime import timedelta
from statistics import median

from .journal import PHASES

# Used until the journal or the monitor has seen real ones. CI: a full green
# run measured 11 min 26 s on 2026-10-21. Build: the two deploys on record took
# 3 and 11 minutes, and a cold one ran past 37 before the shutdown killed it.
DEFAULT_CI_SECS = 15 * 60
DEFAULT_PHASE_SECS = {"prepare": 90, "build": 20 * 60, "push": 60, "copy": 30, "roll": 150}
# autodeploy.timer's OnUnitInactiveSec=5min plus the minute a CI check takes.
CHECK_INTERVAL_SECS = 6 * 60
RECENT = 5


@dataclass
class Remaining:
    secs: float
    overdue: bool = False


def _phase_lengths(run):
    starts = {s.key: s.at for s in run.phases()}
    out = {}
    for i, key in enumerate(PHASES):
        if key not in starts:
            return {}
        end = starts.get(PHASES[i + 1]) if i + 1 < len(PHASES) else run.finished
        if end is None:
            return {}
        out[key] = (end - starts[key]).total_seconds()
    return out


class Estimator:
    def __init__(self, runs, ci_durations, check_interval_secs=CHECK_INTERVAL_SECS):
        self.check_interval_secs = check_interval_secs
        recent = [lengths for r in runs if r.outcome == "deployed" and (lengths := _phase_lengths(r))][-RECENT:]
        if recent:
            self.phase_secs = {k: median(l[k] for l in recent) for k in PHASES}
        else:
            self.phase_secs = dict(DEFAULT_PHASE_SECS)
        recent_ci = list(ci_durations)[-RECENT:]
        self.ci_secs = median(recent_ci) if recent_ci else DEFAULT_CI_SECS
        self.learned = bool(recent)

    @property
    def deploy_secs(self):
        return sum(self.phase_secs.values())

    def deploy_remaining(self, run, now):
        current = run.current_phase() or "prepare"
        started = run.phase_start(current) or run.started
        idx = PHASES.index(current)
        in_phase = self.phase_secs[current] - (now - started).total_seconds()
        later = sum(self.phase_secs[p] for p in PHASES[idx + 1:])
        return Remaining(max(in_phase, 0) + later, overdue=in_phase < 0)

    def waiting_remaining(self, ci_elapsed, last_check_ended, now):
        """CI still running: its rest, then the timer's next check, then a deploy."""
        green_at = now + timedelta(seconds=max(self.ci_secs - ci_elapsed, 0))
        tick = last_check_ended or now
        while tick < green_at:
            tick += timedelta(seconds=self.check_interval_secs)
        return Remaining((tick - now).total_seconds() + self.deploy_secs)
