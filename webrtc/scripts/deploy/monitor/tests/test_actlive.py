import tempfile
import unittest
from pathlib import Path

from deploymon.actlive import ActLogs
from deploymon.actlog import parse_act_log

FIXTURE = Path(__file__).parent / "fixtures" / "act-live.jsonl"
RUN = "3dfe17ed4bc65d5a9d21b6110a23e0de829cd154f6a13fff3c2b8acbbe8b6922"


class ActLive(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.lines = FIXTURE.read_text().splitlines(keepends=True)

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, text, name=f"20261104T010018Z-b-{RUN}.out", mode="a"):
        with open(self.dir / name, mode) as f:
            f.write(text)

    def test_jobs_count_started_and_finished_legs(self):
        self.write("".join(self.lines))
        logs = ActLogs(self.dir)
        self.assertTrue(logs.poll([RUN]))
        self.assertEqual(logs.jobs(RUN), {
            "build-backend": {"legs_started": 1, "legs_done": ["success"]},
            "migrations": {"legs_started": 1, "legs_done": ["success"]},
            "integration-tests": {"legs_started": 2, "legs_done": []},
        })
        self.assertEqual(logs.slot(RUN), "b")

    def test_a_second_poll_reads_only_new_lines(self):
        first = [l for l in self.lines if "CI/migrations" not in l]
        self.write("".join(first))
        logs = ActLogs(self.dir)
        logs.poll([RUN])
        self.assertNotIn("migrations", logs.jobs(RUN))
        self.write("".join(l for l in self.lines if "CI/migrations" in l))
        self.assertTrue(logs.poll([RUN]))
        self.assertEqual(logs.jobs(RUN)["migrations"]["legs_done"], ["success"])
        self.assertEqual(logs.jobs(RUN)["build-backend"]["legs_done"], ["success"])
        self.assertFalse(logs.poll([RUN]))

    def test_a_half_written_last_line_waits_for_the_next_poll(self):
        last = next(l for l in self.lines if '"jobResult"' in l and "CI/migrations" in l)
        before = self.lines[:self.lines.index(last)]
        self.write("".join(before) + last[:40])
        logs = ActLogs(self.dir)
        logs.poll([RUN])
        self.assertEqual(logs.jobs(RUN)["migrations"]["legs_done"], [])
        self.write(last[40:])
        logs.poll([RUN])
        self.assertEqual(logs.jobs(RUN)["migrations"]["legs_done"], ["success"])

    def test_the_newest_file_of_a_run_wins(self):
        self.write("".join(l for l in self.lines if "CI/migrations" in l), name=f"20261104T000000Z-a-{RUN}.out")
        self.write("".join(l for l in self.lines if "CI/build-backend" in l))
        logs = ActLogs(self.dir)
        logs.poll([RUN])
        self.assertEqual(set(logs.jobs(RUN)), {"build-backend"})
        self.assertEqual(logs.slot(RUN), "b")

    def test_started_is_the_utc_start_in_the_newest_files_name(self):
        logs = ActLogs(self.dir)
        self.assertIsNone(logs.started(RUN))
        self.write("", name=f"20261104T000000Z-a-{RUN}.out")
        self.write("")
        self.assertEqual(logs.started(RUN), 1_793_754_018)

    def test_job_log_is_parse_act_log_ready_text(self):
        self.write("".join(self.lines))
        logs = ActLogs(self.dir)
        steps = parse_act_log(logs.job_log(RUN, "migrations"))
        self.assertEqual(steps[0]["name"], "Set up job")
        self.assertEqual(steps[-1]["name"], "Complete job")
        check = next(s for s in steps if s["name"] == "Check new migrations against what the servers already have")
        self.assertEqual(check["state"], "success")
        self.assertIn("    no new migrations", check["lines"])

    def test_a_matrix_jobs_log_is_the_leg_still_running(self):
        self.write("".join(self.lines))
        text = ActLogs(self.dir).job_log(RUN, "integration-tests")
        self.assertTrue(text.startswith("⭐ Run Set up job"))
        self.assertEqual(text.count("⭐ Run Set up job"), 1)
        self.assertIsNone(ActLogs(self.dir).job_log(RUN, "no-such-job"))

    def test_no_directory_means_no_live_data(self):
        logs = ActLogs(self.dir / "missing")
        self.assertFalse(logs.poll([RUN]))
        self.assertEqual(logs.jobs(RUN), {})
        self.assertIsNone(logs.job_log(RUN, "migrations"))
        self.assertIsNone(logs.slot(RUN))

    def test_an_unreadable_file_means_no_live_data(self):
        self.write("".join(self.lines))
        (self.dir / f"20261104T010018Z-b-{RUN}.out").chmod(0)
        logs = ActLogs(self.dir)
        logs.poll([RUN])
        self.assertEqual(logs.jobs(RUN), {})


if __name__ == "__main__":
    unittest.main()
