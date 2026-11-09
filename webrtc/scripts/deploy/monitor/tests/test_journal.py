import json
import unittest
from datetime import datetime
from pathlib import Path

from deploymon.journal import parse_runs

FIXTURES = Path(__file__).parent / "fixtures"


def load_fixture():
    with open(FIXTURES / "journal.jsonl") as f:
        return [json.loads(line) for line in f]


def rec(when, message, ident="auto-deploy-test.sh", pid="100"):
    ts = int(datetime.fromisoformat(when).timestamp() * 1_000_000)
    return {"__REALTIME_TIMESTAMP": str(ts), "MESSAGE": message, "SYSLOG_IDENTIFIER": ident, "_PID": pid}


def sysd(when, message):
    return rec(when, message, ident="systemd", pid="1")


START = "Starting autodeploy.service - Deploy new green commits of gitworkshop's main to the test server..."
FINISH = "Finished autodeploy.service - Deploy new green commits of gitworkshop's main to the test server."
SHA = "4f6dc925320ef212516bafbc385a242a98e17ff3"


class RealJournal(unittest.TestCase):
    def setUp(self):
        self.runs = parse_runs(load_fixture())

    def test_every_start_is_a_run(self):
        self.assertEqual(len(self.runs), 53)

    def test_a_deployed_run_keeps_its_commit_label_and_phases(self):
        run = next(r for r in self.runs if r.sha and r.sha.startswith("1cdf108") and r.outcome == "deployed")
        self.assertEqual(run.label, "1cdf108")
        self.assertEqual([s.key for s in run.phases()], ["prepare", "build", "push", "copy", "roll"])
        build = run.phase_start("build")
        push = run.phase_start("push")
        self.assertAlmostEqual((push - build).total_seconds(), 636.7, delta=1)
        self.assertAlmostEqual((run.finished - run.phase_start("roll")).total_seconds(), 83.9, delta=1)

    def test_waiting_for_ci_is_its_own_outcome(self):
        run = next(r for r in self.runs if r.sha and r.sha.startswith("8636f40"))
        self.assertEqual(run.outcome, "waiting-ci")

    def test_the_shutdown_kill_is_reported_as_killed(self):
        run = next(r for r in self.runs if r.sha and r.sha.startswith("7e74f38") and r.outcome == "killed")
        self.assertEqual(run.current_phase(), "build")
        self.assertIsNotNone(run.ended)

    def test_the_last_run_in_the_fixture_ended(self):
        self.assertEqual(self.runs[-1].sha, SHA)
        self.assertEqual(self.runs[-1].outcome, "waiting-ci")


class Outcomes(unittest.TestCase):
    def test_a_run_with_no_new_commit_is_idle(self):
        runs = parse_runs([sysd("2026-10-30T09:00:00+08:00", START), sysd("2026-10-30T09:00:02+08:00", FINISH)])
        self.assertEqual(runs[0].outcome, "idle")
        self.assertIsNone(runs[0].sha)

    def test_a_run_without_an_end_is_running(self):
        runs = parse_runs([
            sysd("2026-10-30T09:00:00+08:00", START),
            rec("2026-10-30T09:00:01+08:00", f"==> new commit on main: {SHA}"),
            rec("2026-10-30T09:01:00+08:00", "==> building the four images", pid="101"),
        ])
        self.assertEqual(runs[0].outcome, "running")
        self.assertEqual(runs[0].current_phase(), "build")
        self.assertIsNone(runs[0].ended)

    def test_a_failure_before_the_server_is_retried(self):
        runs = parse_runs([
            sysd("2026-10-30T09:00:00+08:00", START),
            rec("2026-10-30T09:00:01+08:00", f"==> new commit on main: {SHA}"),
            rec("2026-10-30T09:03:00+08:00", f"auto-deploy-test: deploying {SHA} failed before the server was touched (try 1 of 3); the next run tries again"),
            sysd("2026-10-30T09:03:00+08:00", "autodeploy.service: Main process exited, code=exited, status=1/FAILURE"),
            sysd("2026-10-30T09:03:00+08:00", "autodeploy.service: Failed with result 'exit-code'."),
        ])
        self.assertEqual(runs[0].outcome, "retrying")
        self.assertIn("try 1 of 3", runs[0].error)

    def test_giving_up_and_a_failed_roll_are_final(self):
        gave_up = parse_runs([
            sysd("2026-10-30T09:00:00+08:00", START),
            rec("2026-10-30T09:00:01+08:00", f"==> new commit on main: {SHA}"),
            rec("2026-10-30T09:03:00+08:00", f"auto-deploy-test: deploying {SHA} failed before the server was touched (try 3 of 3); gave up, a new commit will be tried"),
            sysd("2026-10-30T09:03:00+08:00", "autodeploy.service: Failed with result 'exit-code'."),
        ])
        failed = parse_runs([
            sysd("2026-10-30T09:00:00+08:00", START),
            rec("2026-10-30T09:00:01+08:00", f"==> new commit on main: {SHA}"),
            rec("2026-10-30T09:20:00+08:00", "deploy-test: deploy-roll.sh on autodrafter-video-test ended with 1; see its output above (it rolls back by itself)", pid="101"),
            rec("2026-10-30T09:20:00+08:00", f"auto-deploy-test: deploying {SHA} ended with 1; it will not be tried again (a new commit will)"),
            sysd("2026-10-30T09:20:00+08:00", "autodeploy.service: Failed with result 'exit-code'."),
        ])
        self.assertEqual(gave_up[0].outcome, "gave-up")
        self.assertEqual(failed[0].outcome, "failed")
        self.assertIn("deploy-roll.sh", failed[0].error)

    def test_records_before_the_first_start_still_make_a_run(self):
        runs = parse_runs([
            rec("2026-10-30T09:00:01+08:00", f"==> new commit on main: {SHA}"),
            sysd("2026-10-30T09:00:05+08:00", FINISH),
        ])
        self.assertEqual(len(runs), 1)
        self.assertEqual(runs[0].sha, SHA)

    def test_a_byte_array_message_does_not_break_parsing(self):
        bad = rec("2026-10-30T09:00:01+08:00", "")
        bad["MESSAGE"] = list(b"==> building the four images\xff")
        runs = parse_runs([sysd("2026-10-30T09:00:00+08:00", START), bad])
        self.assertEqual(runs[0].current_phase(), "build")


M_START = "Starting autodeploy-manual.service - Deploy the commit picked on the deploy monitor to the test server..."
M_FINISH = "Finished autodeploy-manual.service - Deploy the commit picked on the deploy monitor to the test server."
MANUAL = "autodeploy-manual.service"


class ManualDeploys(unittest.TestCase):
    def test_a_deploy_by_hand_names_who_asked_and_ends_deployed(self):
        runs = parse_runs([
            sysd("2026-11-06T11:00:00+08:00", M_START),
            rec("2026-11-06T11:00:01+08:00", f"==> deploying {SHA} by hand for dev3", ident="manual-deploy-test.sh"),
            rec("2026-11-06T11:02:00+08:00", "==> building the four images", pid="101"),
            rec("2026-11-06T11:09:00+08:00", f"==> deployed {SHA}", ident="manual-deploy-test.sh"),
            sysd("2026-11-06T11:09:01+08:00", M_FINISH),
        ], unit=MANUAL)
        self.assertEqual(len(runs), 1)
        self.assertEqual((runs[0].sha, runs[0].by, runs[0].outcome), (SHA, "dev3", "deployed"))
        self.assertEqual(runs[0].phase_start("prepare"), runs[0].steps[0].at)

    def test_a_refused_deploy_by_hand_is_failed_with_its_reason(self):
        runs = parse_runs([
            sysd("2026-11-06T11:00:00+08:00", M_START),
            rec("2026-11-06T11:00:01+08:00", f"==> deploying {SHA} by hand for dev3", ident="manual-deploy-test.sh"),
            rec("2026-11-06T11:01:01+08:00", "manual-deploy-test: another deploy is running; press Deploy again when it has finished"),
            sysd("2026-11-06T11:01:01+08:00", "autodeploy-manual.service: Failed with result 'exit-code'."),
        ], unit=MANUAL)
        self.assertEqual(runs[0].outcome, "failed")
        self.assertIn("another deploy is running", runs[0].error)
        self.assertIsNotNone(runs[0].ended)

    def test_a_deploy_that_skipped_ci_says_so_in_who_asked(self):
        runs = parse_runs([
            sysd("2026-11-06T11:00:00+08:00", M_START),
            rec("2026-11-06T11:00:01+08:00", f"==> deploying {SHA} by hand for dev3, CI check skipped",
                ident="manual-deploy-test.sh"),
        ], unit=MANUAL)
        self.assertEqual(runs[0].by, "dev3, CI check skipped")

    def test_the_timers_runs_have_no_by(self):
        runs = parse_runs([sysd("2026-10-30T09:00:00+08:00", START),
                           rec("2026-10-30T09:00:01+08:00", f"==> new commit on main: {SHA}")])
        self.assertIsNone(runs[0].by)


if __name__ == "__main__":
    unittest.main()
