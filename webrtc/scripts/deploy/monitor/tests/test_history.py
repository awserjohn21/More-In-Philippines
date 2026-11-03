import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

from deploymon.history import History


def at(s):
    return datetime.fromisoformat(s)


class Servers(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = Path(self.dir.name) / "history.json"

    def tearDown(self):
        self.dir.cleanup()

    def test_the_first_sight_is_not_a_deploy(self):
        h = History(self.path)
        h.observe_server("production", "v0.9.0-129-gcf12fb0a", at("2026-10-30T09:00:00+08:00"))
        cur = h.current("production")
        self.assertEqual(cur["version"], "v0.9.0-129-gcf12fb0a")
        self.assertIsNone(cur["changed_at"])
        self.assertEqual(h.changes("production"), [])

    def test_a_change_is_recorded_with_the_previous_version(self):
        h = History(self.path)
        h.observe_server("test", "a", at("2026-10-30T09:00:00+08:00"))
        h.observe_server("test", "a", at("2026-10-30T09:00:30+08:00"))
        h.observe_server("test", "b", at("2026-10-30T09:01:00+08:00"))
        cur = h.current("test")
        self.assertEqual(cur["changed_at"], at("2026-10-30T09:01:00+08:00"))
        # Between polls: the change happened after the last time "a" was seen.
        self.assertEqual(cur["last_seen_before"], at("2026-10-30T09:00:30+08:00"))
        self.assertEqual([c["previous"] for c in h.changes("test")], ["a"])

    def test_an_unreachable_server_is_not_a_change(self):
        h = History(self.path)
        h.observe_server("test", "a", at("2026-10-30T09:00:00+08:00"))
        h.observe_server("test", None, at("2026-10-30T09:00:30+08:00"))
        h.observe_server("test", "a", at("2026-10-30T09:01:00+08:00"))
        self.assertEqual(h.changes("test"), [])

    def test_survives_a_restart(self):
        h = History(self.path)
        h.observe_server("test", "a", at("2026-10-30T09:00:00+08:00"))
        h.observe_server("test", "b", at("2026-10-30T09:01:00+08:00"))
        h.save()
        again = History(self.path)
        self.assertEqual(again.current("test")["version"], "b")
        self.assertEqual(len(again.changes("test")), 1)

    def test_a_corrupt_file_starts_fresh(self):
        self.path.write_text("{not json")
        self.assertIsNone(History(self.path).current("test"))

    def test_keeps_a_bounded_number_of_changes(self):
        h = History(self.path, keep=3)
        for i in range(6):
            h.observe_server("test", str(i), at(f"2026-10-30T09:0{i}:00+08:00"))
        self.assertEqual([c["version"] for c in h.changes("test")], ["3", "4", "5"])


class Ci(unittest.TestCase):
    def test_measures_from_first_seen_running_to_concluded(self):
        with tempfile.TemporaryDirectory() as d:
            h = History(Path(d) / "h.json")
            h.observe_ci("abc", "none", at("2026-10-30T09:00:00+08:00"))
            h.observe_ci("abc", "running", at("2026-10-30T09:01:00+08:00"))
            h.observe_ci("abc", "running", at("2026-10-30T09:05:00+08:00"))
            h.observe_ci("abc", "success", at("2026-10-30T09:13:00+08:00"))
            h.observe_ci("abc", "success", at("2026-10-30T09:14:00+08:00"))
            self.assertEqual(h.ci_durations(), [720.0])
            self.assertEqual(h.ci_started("abc"), at("2026-10-30T09:01:00+08:00"))

    def test_a_result_seen_only_when_done_is_not_a_duration(self):
        with tempfile.TemporaryDirectory() as d:
            h = History(Path(d) / "h.json")
            h.observe_ci("abc", "success", at("2026-10-30T09:13:00+08:00"))
            self.assertEqual(h.ci_durations(), [])

    def test_the_file_is_plain_json(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "h.json"
            h = History(p)
            h.observe_server("test", "a", at("2026-10-30T09:00:00+08:00"))
            h.save()
            self.assertIn("servers", json.loads(p.read_text()))


if __name__ == "__main__":
    unittest.main()
