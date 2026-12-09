import json
import tempfile
import unittest
from datetime import datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from deploymon.board import encode_npub
from deploymon.ci import parse_ci
from deploymon.estimate import Estimator
from deploymon.history import History
from deploymon.journal import parse_runs
from deploymon.status import Snapshot, build_state, sha_from_label

FIXTURES = Path(__file__).parent / "fixtures"
MANILA = ZoneInfo("Asia/Manila")
HEAD = "4f6dc925320ef212516bafbc385a242a98e17ff3"
OLD = "8636f40a4d4f5213b9e87e7a1cac4ee78b1e8629"


def at(s):
    return datetime.fromisoformat(s)


def rec(when, message, ident="auto-deploy-test.sh"):
    ts = int(at(when).timestamp() * 1_000_000)
    return {"__REALTIME_TIMESTAMP": str(ts), "MESSAGE": message, "SYSLOG_IDENTIFIER": ident}


START = "Starting autodeploy.service - Deploy new green commits of gitworkshop's main to the test server..."
FINISH = "Finished autodeploy.service - Deploy new green commits of gitworkshop's main to the test server."


def ci(name, state=None):
    with open(FIXTURES / name) as f:
        doc = json.load(f)
    doc["target"]["commit"] = HEAD
    if state == "running":
        doc["ci"]["state"] = "in-progress"
        doc["ci"]["conclusion"] = None
    return parse_ci(doc)


def deployed_run(sha, start, minutes=10):
    s = at(start)
    t = lambda m: (s + timedelta(minutes=m)).isoformat()
    return [
        rec(t(0), START, ident="systemd"),
        rec(t(0), f"==> new commit on main: {sha}"),
        rec(t(1), "==> building the four images"),
        rec(t(minutes - 3), "==> pushing them to registry"),
        rec(t(minutes - 2), "==> copying the deploy files to vm"),
        rec(t(minutes - 1), "==> backing up, migrating and rolling vm to x"),
        rec(t(minutes), f"==> deployed {sha}"),
        rec(t(minutes), FINISH, ident="systemd"),
    ]


def idle_run(start):
    return [rec(start, START, ident="systemd"), rec(start, FINISH, ident="systemd")]


def waiting_run(sha, start):
    return [
        rec(start, START, ident="systemd"),
        rec(start, f"==> new commit on main: {sha}"),
        rec(start, f"==> {sha} has no green CI result yet; trying again next run"),
        rec(start, FINISH, ident="systemd"),
    ]


class Base(unittest.TestCase):
    now = at("2026-10-30T10:00:00+08:00")

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.history = History(Path(self.dir.name) / "h.json")

    def tearDown(self):
        self.dir.cleanup()

    def snap(self, records, ci_status, test_version, prod_version="v0.9.0-129-gcf12fb0a", **kw):
        for env, v in (("test", test_version), ("production", prod_version)):
            if v is not None:
                self.history.observe_server(env, v, self.now - timedelta(hours=1))
                self.history.observe_server(env, v, self.now)
        defaults = dict(
            now=self.now,
            main_sha=HEAD,
            commits={
                HEAD: {"sha": HEAD, "subject": "fix: something", "author": "teammate-b", "date": "2026-10-30T09:20:00+08:00"},
                OLD: {"sha": OLD, "subject": "Merge #1fda8987", "author": "teammate-b", "date": "2026-10-29T16:31:19+08:00"},
            },
            ci=ci_status,
            runs=parse_runs(records),
            servers={
                "test": {"url": "https://test.example", "version": test_version, "overall": "up", "error": None},
                "production": {"url": "https://prod.example", "version": prod_version, "overall": "up", "error": None},
            },
            history=self.history,
            counts={},
            audit={},
            shutdown_at=time(17, 4),
            tz=MANILA,
        )
        defaults.update(kw)
        return Snapshot(**defaults)

    def state(self, snap):
        return build_state(snap, Estimator(snap.runs, ci_durations=[]))

    def warning_texts(self, state):
        return " | ".join(w["text"] for w in state["warnings"])


class Labels(unittest.TestCase):
    def test_reads_the_commit_out_of_a_release_label(self):
        self.assertEqual(sha_from_label("v0.9.0-650-ga63c49e2"), "a63c49e2")
        self.assertEqual(sha_from_label("1cdf108"), "1cdf108")
        self.assertIsNone(sha_from_label("v0.9.0"))
        self.assertIsNone(sha_from_label("unknown"))
        self.assertIsNone(sha_from_label(None))


class PlainVersionTag(Base):
    def test_resolves_plain_version_tag_to_commit_and_subject(self):
        snap = self.snap([], ci("ci-success.json"), test_version="v0.9.7", prod_version="v0.9.7")
        snap.tag_shas = {"v0.9.7": HEAD}
        state = self.state(snap)
        prod = state["servers"]["production"]
        test = state["servers"]["test"]
        self.assertEqual(prod["sha"], HEAD)
        self.assertEqual(prod["short"], HEAD[:8])
        self.assertIsNotNone(prod["subject"])
        self.assertTrue(prod["same_as_test"])
        self.assertEqual(test["sha"], HEAD)


class Releases(Base):
    def test_the_publish_list_reaches_the_page(self):
        releases = {"versions": [{"tag": "v0.9.7", "published": True}], "latest": "v0.9.7", "registry": "r", "error": None}
        snap = self.snap([], ci("ci-success.json"), test_version="v0.9.7", releases=releases)
        self.assertEqual(self.state(snap)["releases"], releases)


class TestServer(Base):
    def test_up_to_date_after_an_auto_deploy(self):
        snap = self.snap(deployed_run(HEAD, "2026-10-30T09:30:00+08:00") + idle_run("2026-10-30T09:46:00+08:00"),
                         ci("ci-success.json"), test_version="v0.9.0-651-g4f6dc925")
        test = self.state(snap)["servers"]["test"]
        self.assertEqual(test["status"]["key"], "up-to-date")
        self.assertEqual(test["sha"], HEAD)
        self.assertEqual(test["deployed_at"], "2026-10-30T09:40:00+08:00")
        self.assertIn("auto deploy", test["deployed_by"])
        self.assertIn("teammate-b", test["deployed_by"])

    def test_waiting_for_ci_with_an_estimate(self):
        snap = self.snap(waiting_run(HEAD, "2026-10-30T09:55:00+08:00"), ci("ci-success.json", "running"),
                         test_version="v0.9.0-650-ga63c49e2")
        state = self.state(snap)
        self.assertEqual(state["servers"]["test"]["status"]["key"], "waiting-ci")
        self.assertEqual(state["main"]["ci"]["state"], "running")
        self.assertIsNotNone(state["pipeline"]["eta"])
        self.assertGreater(at(state["pipeline"]["eta"]["finish_at"]), self.now)

    def test_deploying_shows_the_phase(self):
        records = deployed_run(HEAD, "2026-10-30T09:55:00+08:00", minutes=20)[:3]
        snap = self.snap(records, ci("ci-success.json"), test_version="v0.9.0-650-ga63c49e2")
        state = self.state(snap)
        self.assertEqual(state["servers"]["test"]["status"]["key"], "deploying")
        self.assertEqual(state["pipeline"]["phase"], "build")
        self.assertEqual(state["pipeline"]["state"], "deploying")

    def test_a_run_only_checking_ci_is_not_called_deploying(self):
        # Every timer run on an undeployed commit clones and asks ngit first;
        # most of those end in "no green CI result yet".
        records = deployed_run(HEAD, "2026-10-30T09:59:00+08:00")[:2]
        snap = self.snap(records, ci("ci-success.json", "running"), test_version="v0.9.0-650-ga63c49e2")
        state = self.state(snap)
        self.assertEqual(state["servers"]["test"]["status"]["key"], "waiting-ci")
        self.assertEqual(state["pipeline"]["state"], "waiting-ci")
        self.assertIsNotNone(state["pipeline"]["eta"])

    def test_red_ci_is_never_deployed(self):
        snap = self.snap(waiting_run(HEAD, "2026-10-30T09:55:00+08:00"), ci("ci-failure.json"),
                         test_version="v0.9.0-650-ga63c49e2")
        state = self.state(snap)
        self.assertEqual(state["servers"]["test"]["status"]["key"], "ci-failed")
        self.assertIn("integration-tests", self.warning_texts(state))
        self.assertIsNone(state["pipeline"]["eta"])

    def test_a_skipped_commit_is_flagged_with_the_fix(self):
        # Green CI, and the auto deploy's last run found nothing new: its record
        # already names the head, yet the server runs something else.
        snap = self.snap(waiting_run(HEAD, "2026-10-30T09:40:00+08:00") + idle_run("2026-10-30T09:55:00+08:00"),
                         ci("ci-success.json"), test_version="v0.9.0-650-ga63c49e2")
        state = self.state(snap)
        self.assertEqual(state["servers"]["test"]["status"]["key"], "stuck")
        self.assertIn("/home/autodeploy/.local/state/autodeploy/deployed", self.warning_texts(state))

    def test_a_killed_deploy_is_explained(self):
        records = deployed_run(HEAD, "2026-10-30T09:30:00+08:00", minutes=20)[:3] + [
            rec("2026-10-30T09:45:00+08:00", "autodeploy.service: Main process exited, code=killed, status=15/TERM", ident="systemd"),
            rec("2026-10-30T09:45:00+08:00", "autodeploy.service: Failed with result 'signal'.", ident="systemd"),
        ]
        snap = self.snap(records, ci("ci-success.json"), test_version="v0.9.0-650-ga63c49e2")
        self.assertIn("stopped", self.warning_texts(self.state(snap)))

    def test_a_killed_deploy_of_an_older_commit_is_history_not_a_warning(self):
        # The auto deploy only ever deploys main's newest commit.
        records = deployed_run(OLD, "2026-10-29T16:30:00+08:00", minutes=40)[:3] + [
            rec("2026-10-29T17:04:00+08:00", "autodeploy.service: Main process exited, code=killed, status=15/TERM", ident="systemd"),
            rec("2026-10-29T17:04:00+08:00", "autodeploy.service: Failed with result 'signal'.", ident="systemd"),
        ] + waiting_run(HEAD, "2026-10-30T09:55:00+08:00")
        snap = self.snap(records, ci("ci-success.json", "running"), test_version="v0.9.0-650-ga63c49e2")
        state = self.state(snap)
        self.assertNotIn("stopped", self.warning_texts(state))
        self.assertEqual(state["deploys"][0]["result"], "killed")

    def test_a_manual_deploy_is_not_credited_to_the_auto_deploy(self):
        self.history.observe_server("test", "v0.9.0-650-ga63c49e2", self.now - timedelta(minutes=10))
        snap = self.snap(idle_run("2026-10-30T09:55:00+08:00"), ci("ci-success.json"),
                         test_version=None,
                         servers={
                             "test": {"url": "u", "version": "v0.9.0-651-g4f6dc925", "overall": "up", "error": None},
                             "production": {"url": "p", "version": "v0.9.0-129-gcf12fb0a", "overall": "up", "error": None},
                         })
        self.history.observe_server("test", "v0.9.0-651-g4f6dc925", self.now)
        test = self.state(snap)["servers"]["test"]
        self.assertNotIn("auto deploy", test["deployed_by"])
        self.assertEqual(test["deployed_at"], self.now.isoformat())

    def test_an_unreachable_server_is_shown(self):
        snap = self.snap(idle_run("2026-10-30T09:55:00+08:00"), ci("ci-success.json"), test_version=None,
                         servers={
                             "test": {"url": "u", "version": None, "overall": None, "error": "timed out"},
                             "production": {"url": "p", "version": "v0.9.0-129-gcf12fb0a", "overall": "up", "error": None},
                         })
        state = self.state(snap)
        self.assertEqual(state["servers"]["test"]["status"]["key"], "unreachable")
        self.assertIn("timed out", self.warning_texts(state))


class Pipeline(Base):
    def test_a_deploy_ending_after_the_shutdown_warns(self):
        self.now = at("2026-10-30T16:50:00+08:00")
        records = deployed_run(HEAD, "2026-10-30T16:45:00+08:00", minutes=20)[:3]
        snap = self.snap(records, ci("ci-success.json"), test_version="v0.9.0-650-ga63c49e2")
        self.assertIn("5:04 PM", self.warning_texts(self.state(snap)))

    def test_a_silent_timer_warns(self):
        snap = self.snap(idle_run("2026-10-30T09:30:00+08:00"), ci("ci-success.json"), test_version="v0.9.0-651-g4f6dc925")
        self.assertIn("has not checked", self.warning_texts(self.state(snap)))

    def test_ci_that_never_starts_warns(self):
        self.history.observe_ci(HEAD, "none", self.now - timedelta(minutes=30))
        snap = self.snap(waiting_run(HEAD, "2026-10-30T09:55:00+08:00"), ci("ci-none.json"),
                         test_version="v0.9.0-650-ga63c49e2")
        self.assertIn("ngit ci", self.warning_texts(self.state(snap)))

    def test_history_lists_auto_deploys_newest_first(self):
        records = deployed_run(OLD, "2026-10-30T08:00:00+08:00") + deployed_run(HEAD, "2026-10-30T09:30:00+08:00")
        state = self.state(self.snap(records, ci("ci-success.json"), test_version="v0.9.0-651-g4f6dc925"))
        self.assertEqual([d["sha"] for d in state["deploys"][:2]], [HEAD, OLD])
        self.assertEqual(state["deploys"][0]["duration_secs"], 600)


def manual_run(sha, start, minutes=10, name="dev3"):
    """The deploy button's run: its own unit, and a "by hand" line in place of the timer's."""
    out = []
    for r in deployed_run(sha, start, minutes):
        m = r["MESSAGE"]
        if m.startswith("==> new commit on main"):
            r = {**r, "MESSAGE": f"==> deploying {sha} by hand for {name}"}
        elif r["SYSLOG_IDENTIFIER"] == "systemd":
            r = {**r, "MESSAGE": m.replace("autodeploy.service", "autodeploy-manual.service")}
        out.append(r)
    return out


class ManualDeploys(Base):
    def test_a_deploy_by_hand_is_in_the_history_with_who_asked(self):
        manual = parse_runs(manual_run(OLD, "2026-10-30T09:40:00+08:00"), unit="autodeploy-manual.service")
        snap = self.snap(deployed_run(HEAD, "2026-10-30T09:00:00+08:00"), ci("ci-success.json"),
                         test_version="v0.9.0-650-g8636f40a", manual_runs=manual)
        d = self.state(snap)["deploys"][0]
        self.assertEqual((d["sha"], d["result"], d["by"]), (OLD, "deployed", "by hand, for dev3"))
        self.assertEqual(d["duration_secs"], 600)

    def test_redeploying_the_same_commit_by_hand_moves_the_deployed_time(self):
        manual = parse_runs(manual_run(HEAD, "2026-10-30T10:30:00+08:00"), unit="autodeploy-manual.service")
        snap = self.snap(deployed_run(HEAD, "2026-10-30T09:30:00+08:00") + idle_run("2026-10-30T09:46:00+08:00"),
                         ci("ci-success.json"), test_version="v0.9.0-651-g4f6dc925", manual_runs=manual)
        test = self.state(snap)["servers"]["test"]
        self.assertEqual(test["deployed_at"], "2026-10-30T10:40:00+08:00")
        self.assertTrue(test["deployed_at_exact"])
        self.assertEqual(test["deployed_by"], "by hand, for dev3")

    def test_redeploying_by_hand_beats_when_the_version_was_first_seen(self):
        self.history.observe_server("test", "v0.9.0-651-g4f6dc925", at("2026-10-30T09:00:00+08:00"))
        manual = parse_runs(manual_run(HEAD, "2026-10-30T10:30:00+08:00"), unit="autodeploy-manual.service")
        snap = self.snap(idle_run("2026-10-30T09:46:00+08:00"), ci("ci-success.json"),
                         test_version="v0.9.0-651-g4f6dc925", manual_runs=manual)
        test = self.state(snap)["servers"]["test"]
        self.assertEqual(test["deployed_at"], "2026-10-30T10:40:00+08:00")
        self.assertEqual(test["deployed_by"], "by hand, for dev3")

    def test_an_auto_deploy_after_a_deploy_by_hand_keeps_the_card(self):
        manual = parse_runs(manual_run(HEAD, "2026-10-30T09:00:00+08:00"), unit="autodeploy-manual.service")
        snap = self.snap(deployed_run(HEAD, "2026-10-30T09:30:00+08:00") + idle_run("2026-10-30T09:46:00+08:00"),
                         ci("ci-success.json"), test_version="v0.9.0-651-g4f6dc925", manual_runs=manual)
        test = self.state(snap)["servers"]["test"]
        self.assertEqual(test["deployed_at"], "2026-10-30T09:40:00+08:00")
        self.assertIn("auto deploy", test["deployed_by"])

    def test_going_back_by_hand_is_not_called_stuck(self):
        # The timer has handled HEAD and idles; the test server runs OLD because someone chose it.
        manual = parse_runs(manual_run(OLD, "2026-10-30T09:40:00+08:00"), unit="autodeploy-manual.service")
        records = deployed_run(HEAD, "2026-10-30T09:20:00+08:00") + idle_run("2026-10-30T09:58:00+08:00")
        state = self.state(self.snap(records, ci("ci-success.json"), test_version="v0.9.0-650-g8636f40a",
                                     manual_runs=manual))
        status = state["servers"]["test"]["status"]
        self.assertEqual(status["key"], "held")
        self.assertIn("8636f40a", status["label"])
        self.assertNotIn("sudo rm", self.warning_texts(state))
        self.assertNotEqual(state["pipeline"]["state"], "stuck")

    def test_without_a_deploy_by_hand_the_same_picture_is_still_stuck(self):
        records = deployed_run(HEAD, "2026-10-30T09:20:00+08:00") + idle_run("2026-10-30T09:58:00+08:00")
        state = self.state(self.snap(records, ci("ci-success.json"), test_version="v0.9.0-650-g8636f40a"))
        self.assertEqual(state["servers"]["test"]["status"]["key"], "stuck")

    def test_a_running_deploy_by_hand_shows_on_the_test_server(self):
        manual = parse_runs(manual_run(OLD, "2026-10-30T09:55:00+08:00", minutes=20)[:3], unit="autodeploy-manual.service")
        snap = self.snap(idle_run("2026-10-30T09:58:00+08:00"), ci("ci-success.json"),
                         test_version="v0.9.0-651-g4f6dc925", manual_runs=manual)
        status = self.state(snap)["servers"]["test"]["status"]
        self.assertEqual(status["key"], "deploying")
        self.assertIn("8636f40a", status["label"])
        self.assertIn("by hand", status["label"])


def failed_run(sha, start):
    s = at(start)
    t = lambda m: (s + timedelta(minutes=m)).isoformat()
    return [
        rec(t(0), START, ident="systemd"),
        rec(t(0), f"==> new commit on main: {sha}"),
        rec(t(1), "==> building the four images"),
        rec(t(4), "auto-deploy-test: the web image did not build"),
        rec(t(4), "autodeploy.service: Failed with result 'exit-code'.", ident="systemd"),
    ]


class DeploySteps(Base):
    def test_a_deploy_lists_its_steps_with_their_times(self):
        state = self.state(self.snap(deployed_run(HEAD, "2026-10-30T09:30:00+08:00"), ci("ci-success.json"),
                                     test_version="v0.9.0-651-g4f6dc925"))
        steps = state["deploys"][0]["steps"]
        self.assertEqual([s["label"] for s in steps], ["Cloning and checking CI", "Building the four images", "Pushing the images",
                                                       "Copying the deploy files", "Backup, migrate, roll and health check"])
        self.assertEqual([s["secs"] for s in steps], [60, 360, 60, 60, 60])
        self.assertEqual(sum(s["secs"] for s in steps), state["deploys"][0]["duration_secs"])
        self.assertEqual(steps[0]["started"], "2026-10-30T09:30:00+08:00")
        self.assertEqual({s["state"] for s in steps}, {"done"})

    def test_a_failed_deploy_marks_the_step_it_stopped_on(self):
        state = self.state(self.snap(failed_run(HEAD, "2026-10-30T09:30:00+08:00"), ci("ci-success.json"),
                                     test_version="v0.9.0-651-g4f6dc925"))
        d = state["deploys"][0]
        self.assertEqual(d["result"], "failed")
        self.assertEqual([(s["label"], s["state"]) for s in d["steps"]],
                         [("Cloning and checking CI", "done"), ("Building the four images", "failed")])
        self.assertEqual(d["steps"][1]["secs"], 180)

    def test_a_version_change_has_no_steps(self):
        self.history.observe_server("production", "v0.9.0-129-gcf12fb0a", self.now - timedelta(hours=2))
        self.history.observe_server("production", "v0.9.0-651-g4f6dc925", self.now - timedelta(minutes=5))
        state = self.state(self.snap(idle_run("2026-10-30T09:55:00+08:00"), ci("ci-success.json"),
                                     test_version="v0.9.0-651-g4f6dc925", prod_version="v0.9.0-651-g4f6dc925"))
        prod = [d for d in state["deploys"] if d["env"] == "production"]
        self.assertTrue(prod)
        self.assertTrue(all("steps" not in d for d in prod))


class Health(Base):
    def test_a_server_no_longer_carries_its_health_parts(self):
        snap = self.snap(idle_run("2026-10-30T09:55:00+08:00"), ci("ci-success.json"), test_version="v0.9.0-651-g4f6dc925")
        snap.servers["test"]["components"] = [{"key": "api", "name": "API and sign-in", "status": "up", "latencyMs": 6,
                                               "uptimePercent": 99.99, "detail": None, "days": [{"date": "2026-11-02", "up": 1, "degraded": 0, "down": 0}]}]
        test = self.state(snap)["servers"]["test"]
        self.assertNotIn("components", test)
        self.assertNotIn("health", test)


class Authors(Base):
    KEN = "e60afe59c1baae207049beac29389cf47e4b0ce40cf90903577d307d6e722827"

    def test_each_deploy_names_its_commits_author(self):
        records = deployed_run(OLD, "2026-10-30T08:00:00+08:00") + deployed_run(HEAD, "2026-10-30T09:30:00+08:00")
        state = self.state(self.snap(records, ci("ci-success.json"), test_version="v0.9.0-651-g4f6dc925"))
        self.assertEqual([d["author"] for d in state["deploys"][:2]], ["teammate-b", "teammate-b"])

    def test_npub_authors_are_shown_by_their_profile_name(self):
        npub = encode_npub(self.KEN)
        commits = {HEAD: {"sha": HEAD, "subject": "fix: something", "author": npub, "date": "2026-10-30T09:20:00+08:00"}}
        snap = self.snap(deployed_run(HEAD, "2026-10-30T09:30:00+08:00"), ci("ci-success.json"),
                         test_version="v0.9.0-651-g4f6dc925", commits=commits, names={self.KEN: "teammate-c"})
        state = self.state(snap)
        self.assertEqual(state["deploys"][0]["author"], "teammate-c")
        self.assertEqual(state["main"]["author"], "teammate-c")
        self.assertEqual(state["servers"]["test"]["author"], "teammate-c")
        self.assertIn("merged by teammate-c", state["servers"]["test"]["deployed_by"])


class Production(Base):
    def test_before_monitoring_started(self):
        prod = self.state(self.snap(idle_run("2026-10-30T09:55:00+08:00"), ci("ci-success.json"),
                                    test_version="v0.9.0-651-g4f6dc925"))["servers"]["production"]
        self.assertEqual(prod["status"]["key"], "live")
        self.assertIsNone(prod["deployed_at"])
        self.assertIn("before", prod["deployed_by"])

    def test_names_the_maintainer_when_the_audit_log_knows(self):
        self.history.observe_server("production", "v0.9.0-129-gcf12fb0a", self.now - timedelta(hours=2))
        self.history.observe_server("production", "v0.9.0-651-g4f6dc925", self.now - timedelta(minutes=5))
        snap = self.snap(idle_run("2026-10-30T09:55:00+08:00"), ci("ci-success.json"),
                         test_version="v0.9.0-651-g4f6dc925", prod_version="v0.9.0-651-g4f6dc925",
                         audit={"production": ["dev3@main-org.example"]})
        prod = self.state(snap)["servers"]["production"]
        self.assertEqual(prod["deployed_by"], "dev3@main-org.example")

    def test_says_how_far_behind_test_it_is(self):
        snap = self.snap(idle_run("2026-10-30T09:55:00+08:00"), ci("ci-success.json"),
                         test_version="v0.9.0-651-g4f6dc925", counts={"production_behind_test": 4})
        prod = self.state(snap)["servers"]["production"]
        self.assertEqual(prod["behind_test"], 4)


if __name__ == "__main__":
    unittest.main()
