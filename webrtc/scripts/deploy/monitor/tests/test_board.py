import copy
import json
import unittest
from datetime import datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from deploymon.board import (Board, decode_npub, encode_nevent, encode_npub, pr_renames, pr_title, profile_name,
                             repo_maintainers)

FIXTURES = Path(__file__).parent / "fixtures"
TZ = ZoneInfo("Asia/Manila")
COORD = "8f1e723bcac723f1faafae59e8c372eb58ebb93e0e0e4e31214712e4b6e4214a"
LABELS = {"MoreInLaw-Online": "Online", "MoreInLaw-Offline": "Offline"}
# Between the running run's last renewal (11:32:33) and its expiration.
NOW = datetime.fromtimestamp(1793331200, TZ)
RUNNING = "7bcbb308b17eb8a711682e6f1e44611318e8331bdaa31c9833e1d5451d7231c5"
OFFLINE_RED = "a36624726386fad52c6b9084e164a2f28720f97084448e3a5c5015f39ad467cf"
ONLINE_MAIN = "4f6dc925320ef212516bafbc385a242a98e17ff3"


def events():
    with open(FIXTURES / "ci-events.jsonl") as f:
        return [json.loads(line) for line in f]


def tag(event, name, *values):
    event["tags"] = [t for t in event["tags"] if t[0] != name]
    if values:
        event["tags"].append([name, *values])


def running_event():
    return next(e for e in events() if e["kind"] == 39842 and ["status", "in_progress"] in e["tags"])


def queued(run_id, queued_at, repo="MoreInLaw-Offline", commit="ab" * 20):
    e = copy.deepcopy(running_event())
    e["id"] = run_id * 2
    e["created_at"] = queued_at
    tag(e, "d", run_id)
    tag(e, "status", "queued")
    tag(e, "queued_at", str(queued_at))
    tag(e, "started_at")
    tag(e, "c", commit)
    e["tags"] = [t for t in e["tags"] if t[0] != "a"] + [["a", f"30617:{'7c' * 32}:{repo}"]]
    return e


def board_with(extra=()):
    b = Board(COORD, labels=LABELS, capacity=2)
    for e in [*events(), *extra]:
        b.add(e)
    return b


def build(b, now=NOW, heads=None, shutdown_at=None, prs=None, names=None, authors=None, renames=None, live=None):
    return b.build(now, heads=heads or {}, tz=TZ, shutdown_at=shutdown_at, prs=prs or {}, names=names or {},
                   authors=authors or {}, renames=renames, live=live)


class Parsing(unittest.TestCase):
    def test_add_reports_only_new_events(self):
        b = Board(COORD, labels=LABELS)
        e = events()[0]
        self.assertTrue(b.add(e))
        self.assertFalse(b.add(copy.deepcopy(e)))

    def test_events_from_another_signer_are_ignored(self):
        b = Board(COORD, labels=LABELS)
        e = running_event()
        e["pubkey"] = "00" * 32
        self.assertFalse(b.add(e))
        self.assertEqual(build(b)["runners"][0]["run"], None)

    def test_finished_runs_carry_repo_trigger_and_result(self):
        recent = build(board_with())["recent"]
        red = next(r for r in recent if r["id"] == OFFLINE_RED)
        self.assertEqual((red["repo"], red["label"], red["trigger"], red["ref"]),
                         ("MoreInLaw-Offline", "Offline", "push", "refs/heads/main-dev"))
        self.assertEqual(red["state"], "failure")
        self.assertEqual(red["short"], "a9880c2c")

    def test_failed_jobs_come_from_job_results(self):
        recent = build(board_with())["recent"]
        red = next(r for r in recent if r["id"] == OFFLINE_RED)
        self.assertEqual(red["failed_jobs"], ["budgets", "verify"])

    def test_recent_is_newest_first(self):
        ends = [r["finished_at"] for r in build(board_with())["recent"]]
        self.assertEqual(ends, sorted(ends, reverse=True))

    def test_a_result_wins_over_its_progress_marker(self):
        recent = build(board_with())["recent"]
        ids = [r["id"] for r in recent]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertNotIn(RUNNING, ids)


class Runners(unittest.TestCase):
    def test_the_running_run_takes_runner_1(self):
        state = build(board_with())
        run = state["runners"][0]["run"]
        self.assertEqual(run["id"], RUNNING)
        self.assertEqual(run["label"], "Online")
        self.assertEqual(run["trigger"], "pull_request")
        self.assertIsNone(state["runners"][1]["run"])

    def test_jobs_total_comes_from_the_last_run_of_that_repo(self):
        run = build(board_with())["runners"][0]["run"]
        self.assertEqual(run["jobs_total"], 5)
        self.assertEqual(run["jobs_done"], 0)

    def test_finished_jobs_of_a_running_run_count(self):
        relinked = []
        for j in (e for e in events() if e["kind"] == 9841):
            j["id"] = "f" + j["id"][1:]
            for t in j["tags"]:
                if t[0] == "q" and t[1].startswith("39842:"):
                    t[1] = f"39842:{COORD}:{RUNNING}"
            relinked.append(j)
        run = build(board_with(relinked))["runners"][0]["run"]
        self.assertEqual(run["jobs_done"], 4)
        self.assertEqual(run["failed_jobs"], ["budgets", "verify"])
        self.assertEqual({j["name"]: j["state"] for j in run["jobs"]}["rust"], "success")

    LIVE = {RUNNING: {"build-backend": {"legs_started": 1, "legs_done": ["success"]},
                      "migrations": {"legs_started": 1, "legs_done": ["failure"]},
                      "integration-tests": {"legs_started": 3, "legs_done": ["success"]}}}

    def test_a_running_runs_job_takes_its_state_from_the_live_log(self):
        run = build(board_with(), live=self.LIVE)["runners"][0]["run"]
        jobs = {j["name"]: j for j in run["jobs"]}
        self.assertEqual(jobs["build-backend"]["state"], "success")
        self.assertEqual(jobs["migrations"]["state"], "failure")
        self.assertEqual((jobs["integration-tests"]["state"], jobs["integration-tests"]["legs_done"]), ("running", 1))
        self.assertEqual(jobs["frontend"]["state"], "pending")
        self.assertEqual(run["jobs_done"], 2)
        self.assertEqual(run["failed_jobs"], ["migrations"])

    def test_a_published_job_result_wins_over_the_live_log(self):
        live = {RUNNING: {"rust": {"legs_started": 1, "legs_done": ["failure"]}}}
        relinked = []
        for j in (e for e in events() if e["kind"] == 9841):
            j["id"] = "f" + j["id"][1:]
            for t in j["tags"]:
                if t[0] == "q" and t[1].startswith("39842:"):
                    t[1] = f"39842:{COORD}:{RUNNING}"
            relinked.append(j)
        run = build(board_with(relinked), live=live)["runners"][0]["run"]
        self.assertEqual({j["name"]: j["state"] for j in run["jobs"]}["rust"], "success")

    def test_without_live_data_jobs_stay_pending(self):
        run = build(board_with(), live={})["runners"][0]["run"]
        self.assertEqual({j["state"] for j in run["jobs"]}, {"pending"})

    def test_estimated_finish_is_the_median_of_recent_green_runs(self):
        run = build(board_with())["runners"][0]["run"]
        started = datetime.fromisoformat(run["started_at"])
        self.assertEqual(run["expected_secs"], 1273)
        self.assertEqual(datetime.fromisoformat(run["eta_finish"]), started + timedelta(seconds=1273))

    def test_an_expired_marker_is_not_running(self):
        later = NOW + timedelta(hours=1)
        self.assertIsNone(build(board_with(), now=later)["runners"][0]["run"])

    def test_a_run_keeps_its_runner_when_the_other_finishes(self):
        first = queued("aa" * 32, 1793330000, repo="MoreInLaw-Offline")
        tag(first, "status", "in_progress")
        tag(first, "started_at", "1793330000")
        b = board_with([first])
        state = build(b)
        slots = {r["run"]["id"]: r["slot"] for r in state["runners"] if r["run"]}
        self.assertEqual(slots, {"aa" * 32: 1, RUNNING: 2})
        done = copy.deepcopy(first)
        done["id"] = "ee" * 32
        done["created_at"] = first["created_at"] + 60
        tag(done, "status", "concluded")
        tag(done, "conclusion", "success")
        b.add(done)
        state = build(b)
        self.assertIsNone(state["runners"][0]["run"])
        self.assertEqual(state["runners"][1]["run"]["id"], RUNNING)


class Queue(unittest.TestCase):
    def test_queued_runs_are_in_the_order_they_were_queued(self):
        b = board_with([queued("bb" * 32, 1793331100), queued("cc" * 32, 1793331000)])
        self.assertEqual([r["id"] for r in build(b)["queue"]], ["cc" * 32, "bb" * 32])

    def test_a_queued_run_starts_when_a_runner_frees_up(self):
        b = board_with([queued("bb" * 32, 1793331100)])
        q = build(b)["queue"][0]
        # Runner 2 is free, so it is next; it has not started only because the
        # coordinator has not picked it up yet.
        self.assertEqual(datetime.fromisoformat(q["eta_start"]), NOW)
        self.assertEqual(q["expected_secs"], 511)

    def test_a_third_run_takes_whichever_runner_frees_up_first(self):
        b = board_with([queued("bb" * 32, 1793331100), queued("cc" * 32, 1793331150)])
        q = build(b)["queue"]
        # The first queued Offline run (~8.5 min) ends before the Online run.
        self.assertEqual(datetime.fromisoformat(q[1]["eta_start"]), NOW + timedelta(seconds=511))



def result_of(run_id):
    return next(e for e in events() if e["kind"] == 9842 and ["r", run_id] in e["tags"])


def pr_result():
    return next(e for e in events() if e["kind"] == 9842 and any(t[0] == "E" for t in e["tags"])
                and ["conclusion", "success"] in e["tags"])


class Retry(unittest.TestCase):
    def test_a_failed_push_runs_trigger_repeats_its_repository_commit_workflow_and_branch(self):
        e = result_of(OFFLINE_RED)
        t = board_with().retry_template(OFFLINE_RED)
        self.assertEqual((t["kind"], t["content"]), (9840, ""))
        self.assertEqual(t["tags"][0], ["p", COORD])
        self.assertEqual([x for x in t["tags"] if x[0] == "a"], [x for x in e["tags"] if x[0] == "a"])
        self.assertIn(["c", "a9880c2c704077be1f266de7980d378feadf6cf3"], t["tags"])
        self.assertIn(["w", ".ngit/act/workflows/ci.yml", "43624c908123f6d3067ff8f4674d3d8b5c1d0e1cea87fd6313b0675539f2d8b8"],
                      t["tags"])
        self.assertIn(["r", "refs/heads/main-dev"], t["tags"])
        self.assertIn(["alt", "Manual CI workflow trigger"], t["tags"])
        self.assertFalse(any(x[0] in ("o", "conclusion", "q", "E") for x in t["tags"]))

    def test_a_failed_pull_request_runs_trigger_points_at_the_pull_request(self):
        e = copy.deepcopy(pr_result())
        run_id = "9" * 64
        e["id"] = "8" * 64
        e["tags"] = [x for x in e["tags"] if x[0] not in ("r", "conclusion")] + [["r", run_id], ["conclusion", "failure"]]
        t = board_with([e]).retry_template(run_id)
        for name in ("E", "K", "P", "e", "k"):
            self.assertEqual([x for x in t["tags"] if x[0] == name], [x for x in e["tags"] if x[0] == name])
        self.assertFalse(any(x[0] == "r" for x in t["tags"]))

    def test_a_green_running_queued_or_unknown_run_has_no_trigger(self):
        b = board_with([queued("5" * 64, 1793331000)])
        green = next(x[1] for x in pr_result()["tags"] if x[0] == "r")
        for run_id in (green, RUNNING, "5" * 64, "0" * 64):
            self.assertIsNone(b.retry_template(run_id), run_id)

    def test_find_gives_any_runs_repository_and_state(self):
        b = board_with([queued("5" * 64, 1793331000)])
        self.assertEqual(b.find("5" * 64, NOW.timestamp())["state"], "queued")
        self.assertEqual(b.find(OFFLINE_RED, NOW.timestamp()), {"id": OFFLINE_RED, "owner": b.find(OFFLINE_RED, NOW.timestamp())["owner"],
                                                                  "repo": "MoreInLaw-Offline", "state": "failure"})
        self.assertIsNone(b.find("0" * 64, NOW.timestamp()))

class Mains(unittest.TestCase):
    def test_main_shows_the_newest_run_on_its_commit(self):
        mains = build(board_with(), heads={"MoreInLaw-Online": ONLINE_MAIN, "MoreInLaw-Offline": None})["mains"]
        online = next(m for m in mains if m["repo"] == "MoreInLaw-Online")
        self.assertEqual(online["run"]["trigger"], "manual")
        self.assertEqual(online["state"], "success")
        self.assertEqual(online["short"], "4f6dc925")

    def test_main_without_a_run(self):
        mains = build(board_with(), heads={"MoreInLaw-Online": "12" * 20})["mains"]
        self.assertEqual(mains[0]["state"], "none")

    def test_main_whose_run_is_queued(self):
        b = board_with([queued("bb" * 32, 1793331100, commit="34" * 20)])
        mains = build(b, heads={"MoreInLaw-Offline": "34" * 20})["mains"]
        offline = next(m for m in mains if m["repo"] == "MoreInLaw-Offline")
        self.assertEqual(offline["state"], "queued")

    def test_main_prefers_its_running_run_over_a_later_queued_rerun(self):
        commit = "ddcd9571cc75a89934638ce4d1c923b9e2719461"
        b = board_with([queued("bb" * 32, 1793331100, repo="MoreInLaw-Online", commit=commit)])
        mains = build(b, heads={"MoreInLaw-Online": commit})["mains"]
        self.assertEqual(mains[0]["state"], "running")
        self.assertEqual(mains[0]["run"]["id"], RUNNING)


class Warnings(unittest.TestCase):
    def texts(self, state):
        return " | ".join(w["text"] for w in state["warnings"])

    def test_coordinator_advertising(self):
        state = build(board_with())
        self.assertTrue(state["coordinator"]["online"])
        self.assertNotIn("coordinator", self.texts(state))

    def test_coordinator_gone_quiet(self):
        state = build(board_with(), now=NOW + timedelta(hours=2))
        self.assertFalse(state["coordinator"]["online"])
        self.assertIn("serverlan", self.texts(state))

    def test_no_advertisement_at_all(self):
        b = Board(COORD, labels=LABELS)
        self.assertFalse(build(b)["coordinator"]["online"])

    def test_recent_activity_counts_as_a_heartbeat(self):
        # The advertisement reaches only index.ngit.dev (gitnostr.com refuses
        # it), so a missed one must not read as a dead coordinator while its
        # progress markers keep coming.
        b = Board(COORD, labels=LABELS)
        b.add(running_event())
        state = build(b)
        self.assertTrue(state["coordinator"]["online"])
        self.assertNotIn("coordinator", self.texts(state))
        self.assertEqual(datetime.fromisoformat(state["coordinator"]["seen_at"]).timestamp(),
                         running_event()["created_at"])

    def test_a_run_ending_after_the_shutdown(self):
        state = build(board_with(), shutdown_at=time(11, 40))
        self.assertIn("shuts down", self.texts(state))

    def test_no_shutdown_warning_when_it_ends_before(self):
        state = build(board_with(), shutdown_at=time(17, 4))
        self.assertNotIn("shuts down", self.texts(state))

    def test_red_main(self):
        b = board_with()
        full = next(r["commit"] for r in build(b)["recent"] if r["id"] == OFFLINE_RED)
        self.assertIn("CI failed on Offline's main", self.texts(build(b, heads={"MoreInLaw-Offline": full})))


class Links(unittest.TestCase):
    def test_nevent_matches_nak(self):
        self.assertEqual(encode_nevent("1fda8987ffb1aa7909eb9b1e48cc882a94c35c9daa6631f81de6a2a906b28273"),
                         "nevent1qqsplk5fsllmr2nep84ek8jgejyz49xrtjw65e33lqw7dg4fq6egyuctjh5pw")

    def test_npub_matches_nak(self):
        self.assertEqual(encode_npub("7c35a033c097c6c0c30059fd3473f35711a2b62592813b7abd459027f9b075d9"),
                         "npub10s66qv7qjlrvpscqt87nguln2ug69d39j2qnk74agkgz07dswhvs0hw08v")

    def test_decode_npub_round_trips(self):
        self.assertEqual(decode_npub("npub13u08yw72cu3lr7404ev73smjadvwhwf7pc8yuvfpgufwfdhyy99q2wafl5"), COORD)
        with self.assertRaises(ValueError):
            decode_npub("npub13u08yw72cu3lr7404ev73smjadvwhwf7pc8yuvfpgufwfdhyy99q2wafl6")

    def test_a_pull_request_links_to_gitworkshop_with_its_title_and_author(self):
        pr = "1fda8987ffb1aa7909eb9b1e48cc882a94c35c9daa6631f81de6a2a906b28273"
        author = "e60afe59c1baae207049beac29389cf47e4b0ce40cf90903577d307d6e722827"
        run = build(board_with(), prs={pr: "Add the CI tab"}, names={author: "teammate-c"})["runners"][0]["run"]
        self.assertEqual(run["pr"]["title"], "Add the CI tab")
        self.assertEqual(run["pr"]["author"], "teammate-c")
        self.assertEqual(run["link"], "https://gitworkshop.dev/npub10s66qv7qjlrvpscqt87nguln2ug69d39j2qnk74agkgz07dswhvs0hw08v"
                                      "/relay.ngit.dev/MoreInLaw-Online/prs/"
                                      "nevent1qqsplk5fsllmr2nep84ek8jgejyz49xrtjw65e33lqw7dg4fq6egyuctjh5pw")

    def test_lookups_wanted_are_the_unknown_ones(self):
        b = board_with()
        want = b.wanted(prs={}, names={})
        self.assertIn("1fda8987ffb1aa7909eb9b1e48cc882a94c35c9daa6631f81de6a2a906b28273", want["prs"])
        self.assertIn("e60afe59c1baae207049beac29389cf47e4b0ce40cf90903577d307d6e722827", want["names"])
        self.assertEqual(b.wanted(prs={p: "" for p in want["prs"]}, names={n: "" for n in want["names"]}),
                         {"prs": set(), "names": set(), "commits": set()})

    def test_pr_title_and_profile_name(self):
        self.assertEqual(pr_title({"kind": 1618, "tags": [["subject", "Fix it"]], "content": "body"}), "Fix it")
        self.assertEqual(pr_title({"kind": 1618, "tags": [], "content": "First line\nmore"}), "First line")
        self.assertEqual(profile_name({"kind": 0, "content": json.dumps({"display_name": "teammate-c", "name": "k"})}), "teammate-c")
        self.assertEqual(profile_name({"kind": 0, "content": "not json"}), None)


class Authors(unittest.TestCase):
    KEN = "e60afe59c1baae207049beac29389cf47e4b0ce40cf90903577d307d6e722827"
    OTHER_PUSH = "7e74f38b1758a6ec07011acc8a6ddf5f7f9c20d2"

    def push_run(self, **kw):
        return next(r for r in build(board_with(), **kw)["recent"] if r["trigger"] == "push" and r["commit"] == ONLINE_MAIN)

    def test_a_push_run_names_its_commit_author(self):
        self.assertEqual(self.push_run(authors={ONLINE_MAIN: "teammate-b"})["author"], "teammate-b")

    def test_an_npub_author_shows_its_profile_name(self):
        run = self.push_run(names={self.KEN: "teammate-c"}, authors={ONLINE_MAIN: encode_npub(self.KEN)})
        self.assertEqual(run["author"], "teammate-c")

    def test_an_npub_without_a_profile_name_stays_an_npub(self):
        run = self.push_run(names={self.KEN: ""}, authors={ONLINE_MAIN: encode_npub(self.KEN)})
        self.assertEqual(run["author"], encode_npub(self.KEN))

    def test_a_pull_request_run_names_the_pull_request_author(self):
        run = build(board_with(), names={self.KEN: "teammate-c"})["runners"][0]["run"]
        self.assertEqual(run["author"], "teammate-c")

    def test_wanted_commits_are_the_repos_own_runs_without_a_pull_request(self):
        b = board_with()
        want = b.wanted(prs={}, names={}, authors={}, repo="MoreInLaw-Online")
        self.assertEqual(want["commits"], {ONLINE_MAIN, self.OTHER_PUSH})
        known = {ONLINE_MAIN: "teammate-b", self.OTHER_PUSH: "teammate-b"}
        self.assertEqual(b.wanted(prs={}, names={}, authors=known, repo="MoreInLaw-Online")["commits"], set())

    def test_npub_authors_are_wanted_for_their_names(self):
        want = board_with().wanted(prs={}, names={}, authors={ONLINE_MAIN: encode_npub(self.KEN), self.OTHER_PUSH: "teammate-b"})
        self.assertIn(self.KEN, want["names"])
        self.assertEqual(want["commits"], set())


class JobLogs(unittest.TestCase):
    def test_a_runs_job_log_is_its_published_log(self):
        job = next(e for e in events() if e["kind"] == 9841 and ["job", "budgets"] in [t[:2] for t in e["tags"]])
        run_id = next(t[1] for t in job["tags"] if t[0] == "q" and t[1].startswith("39842:")).rsplit(":", 1)[-1]
        self.assertEqual(board_with().job_log(run_id, "budgets"), job["content"])

    def test_an_unknown_run_or_job_has_no_log(self):
        b = board_with()
        self.assertIsNone(b.job_log("0" * 64, "budgets"))
        job = next(e for e in events() if e["kind"] == 9841)
        run_id = next(t[1] for t in job["tags"] if t[0] == "q" and t[1].startswith("39842:")).rsplit(":", 1)[-1]
        self.assertIsNone(b.job_log(run_id, "no-such-job"))


class Renames(unittest.TestCase):
    PR = "1fda8987ffb1aa7909eb9b1e48cc882a94c35c9daa6631f81de6a2a906b28273"
    KEN = "e60afe59c1baae207049beac29389cf47e4b0ce40cf90903577d307d6e722827"
    MAINTAINER = "cc19a074bab8b8a685751e0a1abf300443f6b69750552f84b109e63f12cd873b"
    OWNER = "7c35a033c097c6c0c30059fd3473f35711a2b62592813b7abd459027f9b075d9"

    def rename(self, subject, at, by=KEN, pr=PR, namespace="#subject"):
        return {"kind": 1985, "pubkey": by, "created_at": at,
                "tags": [["L", namespace], ["l", subject, namespace], ["e", pr, "wss://relay.ngit.dev"], ["p", by]]}

    def allowed(self, *extra):
        return {self.PR: {self.KEN, *extra}}

    def test_a_rename_replaces_the_opening_title(self):
        run = build(board_with(), prs={self.PR: "Add the CI tab"},
                    renames={self.PR: (100, "Show the CI queue")})["runners"][0]["run"]
        self.assertEqual(run["pr"]["title"], "Show the CI queue")

    def test_the_newest_rename_wins(self):
        events = [self.rename("Second", 200), self.rename("First", 100)]
        self.assertEqual(pr_renames(events, self.allowed()), {self.PR: (200, "Second")})

    def test_an_older_rename_does_not_replace_a_known_newer_one(self):
        known = {self.PR: (300, "Known")}
        self.assertEqual(pr_renames([self.rename("Older", 200)], self.allowed(), known), known)
        self.assertEqual(pr_renames([], self.allowed(), known), known)

    def test_other_labels_are_not_renames(self):
        self.assertEqual(pr_renames([self.rename("enhancement", 100, namespace="#t")], self.allowed()), {})

    def test_a_rename_by_a_maintainer_counts_and_by_a_stranger_does_not(self):
        events = [self.rename("By a maintainer", 100, by=self.MAINTAINER), self.rename("By a stranger", 200, by="00" * 32)]
        self.assertEqual(pr_renames(events, self.allowed(self.MAINTAINER)), {self.PR: (100, "By a maintainer")})

    def test_a_rename_of_a_pr_not_on_the_board_is_ignored(self):
        known = {"ff" * 32: (100, "Gone")}
        self.assertEqual(pr_renames([self.rename("Elsewhere", 100, pr="ee" * 32)], self.allowed(), known), {})

    def test_shown_prs_names_each_prs_author_and_repo(self):
        self.assertEqual(board_with().shown_prs()[self.PR], (self.KEN, self.OWNER, "MoreInLaw-Online"))

    def test_repo_maintainers_includes_the_signer(self):
        event = {"kind": 30617, "pubkey": "aa" * 32, "tags": [["d", "r"], ["maintainers", "bb" * 32, "cc" * 32]]}
        self.assertEqual(repo_maintainers(event), {"aa" * 32, "bb" * 32, "cc" * 32})


class Pruning(unittest.TestCase):
    def test_old_events_are_dropped(self):
        b = board_with()
        b.prune(NOW + timedelta(days=5))
        self.assertEqual(build(b, now=NOW + timedelta(days=5))["recent"], [])


if __name__ == "__main__":
    unittest.main()
