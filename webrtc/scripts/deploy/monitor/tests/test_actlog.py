import json
import unittest
from pathlib import Path

from deploymon.actlog import go_secs, parse_act_log

FIXTURES = Path(__file__).parent / "fixtures"


def job_log(job):
    with open(FIXTURES / "ci-events.jsonl") as f:
        events = [json.loads(line) for line in f]
    return next(e["content"] for e in events if e["kind"] == 9841 and ["job", job] in [t[:2] for t in e["tags"]])


class ActLog(unittest.TestCase):
    def test_a_failed_job_splits_into_its_named_steps(self):
        steps = parse_act_log(job_log("budgets"))
        self.assertEqual([s["name"] for s in steps], ["Set up job", "actions/checkout@v7", "actions/setup-node@v7", "actions/cache@v4",
                                                      "Install", "Check open-source licences", "Complete job"])
        failed = steps[5]
        self.assertEqual((failed["state"], failed["secs"]), ("failure", 13.45))
        self.assertTrue(any("Cargo.lock changed" in line for line in failed["lines"]))
        self.assertEqual(steps[0]["state"], "success")

    def test_blank_lines_are_dropped(self):
        for step in parse_act_log(job_log("budgets")):
            self.assertTrue(all(line.strip() for line in step["lines"]))

    def test_a_log_that_starts_mid_job_opens_with_earlier_output(self):
        steps = parse_act_log(job_log("rust"))
        self.assertEqual(steps[0]["name"], "Earlier output")
        self.assertEqual([s["name"] for s in steps[1:]], ["Post actions/cache@v4", "Complete job"])

    def test_a_log_without_step_markers_is_one_step(self):
        self.assertEqual(parse_act_log("just\noutput"), [{"name": "Log", "state": "unknown", "secs": None, "lines": ["just", "output"]}])

    def test_an_empty_log_has_no_steps(self):
        self.assertEqual(parse_act_log(""), [])

    def test_go_durations(self):
        self.assertEqual(go_secs("491.566613ms"), 0.492)
        self.assertEqual(go_secs("13.450396335s"), 13.45)
        self.assertEqual(go_secs("1m2.5s"), 62.5)
        self.assertIsNone(go_secs(""))


if __name__ == "__main__":
    unittest.main()
