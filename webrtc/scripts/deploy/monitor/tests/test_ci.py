import copy
import json
import unittest
from pathlib import Path

from deploymon.ci import parse_ci

FIXTURES = Path(__file__).parent / "fixtures"


def load(name):
    with open(FIXTURES / name) as f:
        return json.load(f)


class ParseCi(unittest.TestCase):
    def test_green_and_trusted(self):
        ci = parse_ci(load("ci-success.json"))
        self.assertEqual(ci.state, "success")
        self.assertTrue(ci.trusted)
        self.assertTrue(ci.deployable)
        self.assertEqual(
            [j["name"] for j in ci.jobs],
            ["build-backend", "code-quality", "frontend", "integration-tests", "migrations"],
        )

    def test_red_names_the_failed_job(self):
        ci = parse_ci(load("ci-failure.json"))
        self.assertEqual(ci.state, "failure")
        self.assertFalse(ci.deployable)
        self.assertEqual(ci.failed_jobs, ["integration-tests"])

    def test_no_runs(self):
        ci = parse_ci(load("ci-none.json"))
        self.assertEqual(ci.state, "none")
        self.assertEqual(ci.jobs, [])

    def test_a_run_not_concluded_is_running(self):
        doc = load("ci-failure.json")
        doc["ci"]["state"] = "in-progress"
        doc["ci"]["conclusion"] = None
        run = doc["ci"]["runs"][0]
        run["state"] = "in-progress"
        run["conclusion"] = None
        run["jobs"][1]["conclusion"] = None
        ci = parse_ci(doc)
        self.assertEqual(ci.state, "running")
        self.assertEqual(ci.jobs[1]["conclusion"], None)

    def test_green_without_a_maintainer_does_not_deploy(self):
        doc = load("ci-success.json")
        doc["ci"]["runs"][0]["classification"] = "operationally-associated"
        ci = parse_ci(doc)
        self.assertEqual(ci.state, "success")
        self.assertFalse(ci.trusted)
        self.assertFalse(ci.deployable)

    def test_the_newest_attempt_decides(self):
        doc = load("ci-success.json")
        retry = copy.deepcopy(doc["ci"]["runs"][0])
        failed = copy.deepcopy(retry)
        failed["attempt_of"] = 1
        failed["conclusion"] = "failure"
        retry["attempt_of"] = 2
        doc["ci"]["runs"] = [retry, failed]
        self.assertEqual(parse_ci(doc).state, "success")

    def test_an_unexpected_document_is_unknown(self):
        self.assertEqual(parse_ci({"command_status": "error"}).state, "unknown")
        self.assertEqual(parse_ci(None).state, "unknown")


if __name__ == "__main__":
    unittest.main()
