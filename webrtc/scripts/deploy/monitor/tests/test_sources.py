import subprocess
import unittest
from unittest import mock

from deploymon import sources
from deploymon.sources import components_of


class Journal(unittest.TestCase):
    def test_a_unit_with_no_entries_yet_has_no_records(self):
        # journalctl -g exits 1 when nothing matches, as for the Deploy button's unit before its first press.
        none = subprocess.CalledProcessError(1, ["journalctl"], output="", stderr="")
        with mock.patch.object(sources, "_run", side_effect=none):
            self.assertEqual(sources.read_journal("autodeploy-manual.service"), [])

    def test_a_real_failure_still_raises(self):
        broken = subprocess.CalledProcessError(1, ["journalctl"], output="", stderr="Failed to open journal")
        with mock.patch.object(sources, "_run", side_effect=broken):
            with self.assertRaises(subprocess.CalledProcessError):
                sources.read_journal("autodeploy.service")

STATUS = {"overall": "degraded", "components": [
    {"key": "video", "name": "Video consultations", "status": "degraded", "latencyMs": 7, "uptimePercent": 99.83,
     "detail": "Calls connect, but shared notes during a call may not load.", "checkedAt": "2026-11-03T06:31:23Z",
     "days": [{"date": "2026-11-02", "up": 0, "degraded": 399, "down": 3}]},
]}


class Components(unittest.TestCase):
    def test_keeps_what_the_health_tab_shows(self):
        self.assertEqual(components_of(STATUS), [{
            "key": "video", "name": "Video consultations", "status": "degraded", "latencyMs": 7, "uptimePercent": 99.83,
            "detail": "Calls connect, but shared notes during a call may not load.",
            "days": [{"date": "2026-11-02", "up": 0, "degraded": 399, "down": 3}]}])

    def test_a_status_without_components_has_none(self):
        self.assertIsNone(components_of({"overall": "up"}))
        self.assertIsNone(components_of(None))


if __name__ == "__main__":
    unittest.main()
