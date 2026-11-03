import unittest

from deploymon.sources import components_of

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
