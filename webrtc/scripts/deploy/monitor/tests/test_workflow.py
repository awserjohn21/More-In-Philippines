import unittest

from deploymon.workflow import parse_jobs, needs_for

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
