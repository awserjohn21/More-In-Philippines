import unittest

from deploymon.workflow import add_needs, needs_for, parse_jobs, run_list, workflow_key

CI = """
name: CI
on:
  push:
    branches: [main]
jobs:
  changes:
    runs-on: ubuntu-latest
    outputs:
      backend: x
  build-backend:
    needs: changes
    steps:
      - run: echo "needs: fake"
  integration-tests:
    name: Integration tests
    needs:
      - build-backend
      - changes
    strategy:
      matrix:
        coll: [a, b]
  frontend:
    needs: [changes]
  deploy:
    needs: [build-backend, integration-tests, frontend]   # comment
"""


class Parse(unittest.TestCase):
    def test_reads_each_jobs_needs_in_every_form(self):
        jobs = parse_jobs(CI)
        self.assertEqual(list(jobs), ["changes", "build-backend", "integration-tests", "frontend", "deploy"])
        self.assertEqual(jobs["changes"]["needs"], [])
        self.assertEqual(jobs["build-backend"]["needs"], ["changes"])
        self.assertEqual(jobs["integration-tests"], {"name": "Integration tests", "needs": ["build-backend", "changes"]})
        self.assertEqual(jobs["frontend"]["needs"], ["changes"])
        self.assertEqual(jobs["deploy"]["needs"], ["build-backend", "integration-tests", "frontend"])

    def test_text_without_jobs_gives_nothing(self):
        self.assertEqual(parse_jobs("name: x\non: push\n"), {})


class NeedsFor(unittest.TestCase):
    def test_maps_the_runs_job_names_and_drops_jobs_it_did_not_report(self):
        jobs = parse_jobs(CI)
        got = needs_for(jobs, ["build-backend", "Integration tests", "frontend"])
        self.assertEqual(got, {"build-backend": [], "Integration tests": ["build-backend"], "frontend": []})

    def test_unknown_jobs_get_no_edges(self):
        self.assertEqual(needs_for({}, ["a"]), {"a": []})


if __name__ == "__main__":
    unittest.main()


class AddNeeds(unittest.TestCase):
    def test_each_run_takes_the_workflow_at_its_own_commit(self):
        chained = {"a": {"name": None, "needs": []}, "b": {"name": None, "needs": ["a"]}}
        run = {"repo": "MoreInLaw-Offline", "commit": "c1", "workflow": "ci.yml", "jobs": [{"name": "a"}, {"name": "b"}]}
        other = {"repo": "MoreInLaw-Offline", "commit": "c2", "workflow": "ci.yml", "jobs": [{"name": "a"}, {"name": "b"}]}
        state = add_needs({"runners": [{"run": run}], "recent": [other]},
                          {("MoreInLaw-Offline", "c1", "ci.yml"): chained})
        self.assertEqual(state["runners"][0]["run"]["needs"], {"a": [], "b": ["a"]})
        self.assertNotIn("needs", state["recent"][0])

    def test_jobs_not_started_yet_are_drawn_waiting_then_skipped_once_the_run_ends(self):
        chain = {"a": {"name": None, "needs": []}, "b": {"name": None, "needs": ["a"]}, "c": {"name": None, "needs": ["b"]}}
        key = ("r", "c1", "ci.yml")
        running = {"repo": "r", "commit": "c1", "workflow": "ci.yml", "state": "running",
                   "jobs": [{"name": "a", "state": "running"}], "jobs_total": 1}
        ended = {**running, "state": "failure", "jobs": [{"name": "a", "state": "failure"}]}
        add_needs({"runners": [{"run": running}], "recent": [ended]}, {key: chain})
        self.assertEqual([(j["name"], j["state"]) for j in running["jobs"]], [("a", "running"), ("b", "pending"), ("c", "pending")])
        self.assertEqual(running["jobs_total"], 3)
        self.assertEqual(running["needs"], {"a": [], "b": ["a"], "c": ["b"]})
        self.assertEqual([j["state"] for j in ended["jobs"]], ["failure", "not-run", "not-run"])

    def test_waiting_jobs_take_the_runs_naming(self):
        jobs = {"budgets": {"name": "Balance budgets", "needs": []}, "verify": {"name": "Verify", "needs": ["budgets"]}}
        by_name = {"repo": "r", "commit": "c", "workflow": "w", "state": "running", "jobs": [{"name": "Balance budgets"}]}
        by_id = {**by_name, "jobs": [{"name": "budgets"}]}
        add_needs({"queue": [by_name, by_id]}, {("r", "c", "w"): jobs})
        self.assertEqual(by_name["needs"], {"Balance budgets": [], "Verify": ["Balance budgets"]})
        self.assertEqual(by_id["needs"], {"budgets": [], "verify": ["budgets"]})

    def test_runs_without_jobs_or_commit_want_no_workflow(self):
        self.assertIsNone(workflow_key({"repo": "r", "commit": "c", "workflow": "w", "jobs": []}))
        self.assertIsNone(workflow_key({"repo": "r", "workflow": "w", "jobs": [{"name": "a"}]}))
        self.assertEqual(workflow_key({"repo": "r", "commit": "c", "workflow": "w", "jobs": [{"name": "a"}]}), ("r", "c", "w"))
        self.assertEqual(len(run_list({"runners": [{"run": {"commit": "c"}}, {}], "queue": [{}], "recent": [{}, {}]})), 4)


class NeedsUnderRunNames(unittest.TestCase):
    def test_a_run_that_reports_job_ids_keeps_needs_of_named_jobs(self):
        jobs = {"budgets": {"name": "Balance budgets", "needs": []},
                "rust-android": {"name": "Rust, Android", "needs": ["budgets"]},
                "verify": {"name": "verify", "needs": ["budgets", "rust-android"]}}
        self.assertEqual(needs_for(jobs, ["budgets", "rust-android", "verify"]),
                         {"budgets": [], "rust-android": ["budgets"], "verify": ["budgets", "rust-android"]})
        self.assertEqual(needs_for(jobs, ["Balance budgets", "Rust, Android"]),
                         {"Balance budgets": [], "Rust, Android": ["Balance budgets"]})
