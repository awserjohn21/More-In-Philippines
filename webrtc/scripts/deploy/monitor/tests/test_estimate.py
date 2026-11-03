import json
import unittest
from datetime import datetime, timedelta
from pathlib import Path

from deploymon.estimate import DEFAULT_CI_SECS, DEFAULT_PHASE_SECS, Estimator
from deploymon.journal import parse_runs

FIXTURES = Path(__file__).parent / "fixtures"
SHA = "4f6dc925320ef212516bafbc385a242a98e17ff3"


def at(s):
    return datetime.fromisoformat(s)


def rec(when, message, ident="auto-deploy-test.sh"):
    ts = int(at(when).timestamp() * 1_000_000)
    return {"__REALTIME_TIMESTAMP": str(ts), "MESSAGE": message, "SYSLOG_IDENTIFIER": ident}


def fixture_runs():
    with open(FIXTURES / "journal.jsonl") as f:
        return parse_runs(json.loads(line) for line in f)


def running_run(build_started):
    return parse_runs([
        rec("2026-10-30T09:59:00+08:00", "Starting autodeploy.service - x...", ident="systemd"),
        rec("2026-10-30T09:59:01+08:00", f"==> new commit on main: {SHA}"),
        rec(build_started, "==> building the four images"),
    ])[-1]


class Typical(unittest.TestCase):
    def test_learns_each_phase_from_past_deploys(self):
        est = Estimator(fixture_runs(), ci_durations=[])
        # Two deploys in the fixture: builds of 636.7s and 186.2s.
        self.assertAlmostEqual(est.phase_secs["build"], (636.7 + 186.2) / 2, delta=2)
        self.assertGreater(est.deploy_secs, est.phase_secs["build"])

    def test_falls_back_to_defaults_without_history(self):
        est = Estimator([], ci_durations=[])
        self.assertEqual(est.phase_secs, DEFAULT_PHASE_SECS)
        self.assertEqual(est.ci_secs, DEFAULT_CI_SECS)

    def test_ci_uses_the_median_of_what_was_seen(self):
        self.assertEqual(Estimator([], ci_durations=[600, 700, 6000]).ci_secs, 700)


class Remaining(unittest.TestCase):
    def setUp(self):
        self.est = Estimator([], ci_durations=[])

    def test_mid_build(self):
        run = running_run("2026-10-30T10:00:00+08:00")
        now = at("2026-10-30T10:05:00+08:00")
        left = self.est.deploy_remaining(run, now)
        later = sum(DEFAULT_PHASE_SECS[p] for p in ("push", "copy", "roll"))
        self.assertAlmostEqual(left.secs, DEFAULT_PHASE_SECS["build"] - 300 + later)
        self.assertFalse(left.overdue)

    def test_a_phase_running_long_is_overdue_not_negative(self):
        run = running_run("2026-10-30T10:00:00+08:00")
        now = at("2026-10-30T10:00:00+08:00") + timedelta(seconds=DEFAULT_PHASE_SECS["build"] * 3)
        left = self.est.deploy_remaining(run, now)
        self.assertTrue(left.overdue)
        self.assertGreaterEqual(left.secs, sum(DEFAULT_PHASE_SECS[p] for p in ("push", "copy", "roll")))

    def test_waiting_for_ci_adds_ci_the_next_check_and_the_deploy(self):
        last_check_ended = at("2026-10-30T10:00:00+08:00")
        now = at("2026-10-30T10:02:00+08:00")
        left = self.est.waiting_remaining(ci_elapsed=120, last_check_ended=last_check_ended, now=now)
        self.assertAlmostEqual(
            left.secs,
            (DEFAULT_CI_SECS - 120) + self.est.deploy_secs,
            delta=self.est.check_interval_secs,
        )
        self.assertGreaterEqual(left.secs, (DEFAULT_CI_SECS - 120) + self.est.deploy_secs)


if __name__ == "__main__":
    unittest.main()
