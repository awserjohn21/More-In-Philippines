import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from deploymon.host import read_host, unit_kind

NOW = datetime(2026, 11, 25, 10, 0, 30, tzinfo=timezone.utc)
SNAP = {"at": int(datetime(2026, 11, 25, 10, 0, 20, tzinfo=timezone.utc).timestamp()), "hostname": "dev-1",
        "cpus": 16, "load": [1.5, 1.0, 0.5], "uptime_secs": 3600,
        "mem": {"total": 64, "available": 16}, "swap": {"total": 0, "free": 0},
        "disks": [{"mount": "/", "size": 1000, "used": 870, "avail": 130}],
        "temps": [{"chip": "k10temp", "label": "Tctl", "c": 61.5}],
        "units": [{"Id": "docker.service", "Description": "Docker", "LoadState": "loaded", "ActiveState": "active",
                   "SubState": "running", "Result": "success", "ActiveEnterTimestamp": "@1795600800"},
                  {"Id": "autodeploy.timer", "ActiveState": "active", "SubState": "waiting", "Result": "success",
                   "ActiveEnterTimestamp": "", "NextElapseUSecRealtime": "@1795600860"}]}


class ReadHost(unittest.TestCase):
    def read(self, data, now=NOW):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "host.json"
            if data is not None:
                p.write_text(data if isinstance(data, str) else json.dumps(data))
            return read_host(p, now)

    def test_a_fresh_snapshot_is_passed_on_with_its_age(self):
        h = self.read(SNAP)
        self.assertTrue(h["ok"])
        self.assertFalse(h["stale"])
        self.assertEqual(h["age_secs"], 10)
        self.assertEqual(h["disks"][0]["pct"], 87.0)
        self.assertEqual(h["mem"]["used_pct"], 75.0)
        self.assertEqual(h["units"][0]["kind"], "success")
        self.assertEqual(h["units"][0]["since"], "2026-11-25T10:00:00+00:00")
        self.assertEqual((h["units"][1]["since"], h["units"][1]["next"]), (None, "2026-11-25T10:01:00+00:00"))

    def test_an_old_snapshot_is_stale(self):
        h = self.read(SNAP, now=datetime(2026, 11, 25, 10, 5, tzinfo=timezone.utc))
        self.assertTrue(h["stale"])

    def test_a_missing_or_broken_file_says_so(self):
        self.assertEqual(self.read(None)["ok"], False)
        self.assertIn("host-snapshot", self.read(None)["error"])
        self.assertEqual(self.read("{not json")["ok"], False)


class UnitKind(unittest.TestCase):
    def k(self, active, sub, result="success"):
        return unit_kind({"ActiveState": active, "SubState": sub, "Result": result, "Id": "x.service"})

    def test_states(self):
        self.assertEqual(self.k("active", "running"), "success")
        self.assertEqual(self.k("active", "waiting"), "success")
        self.assertEqual(self.k("active", "exited"), "success")
        self.assertEqual(self.k("failed", "failed", "exit-code"), "failure")
        self.assertEqual(self.k("inactive", "dead", "exit-code"), "failure")
        self.assertEqual(self.k("activating", "start"), "running")
        self.assertEqual(self.k("inactive", "dead"), "neutral")


if __name__ == "__main__":
    unittest.main()