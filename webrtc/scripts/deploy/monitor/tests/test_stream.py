import json
import sys
import threading
import unittest

from deploymon.stream import RelayStream, nak_events

LINES = [json.dumps({"id": "1", "kind": 1}), "connecting... not json", json.dumps({"id": "2", "kind": 1})]


def fake(lines, then_sleep=0):
    script = f"import time,sys\nfor l in {lines!r}: print(l, flush=True)\ntime.sleep({then_sleep})"
    return [sys.executable, "-c", script]


class Stream(unittest.TestCase):
    def test_events_reach_the_callback_and_noise_is_skipped(self):
        got, done = [], threading.Event()

        def on_event(e):
            got.append(e["id"])
            if len(got) == 2:
                done.set()

        s = RelayStream(lambda: fake(LINES, then_sleep=5), on_event, backoff_secs=0.1)
        s.start()
        self.assertTrue(done.wait(5))
        self.assertEqual(got, ["1", "2"])
        self.assertTrue(s.status()["connected"])
        s.stop()

    def test_it_restarts_when_the_process_exits(self):
        starts = []

        def command():
            starts.append(1)
            return fake([])

        s = RelayStream(command, lambda e: None, backoff_secs=0.05)
        s.start()
        for _ in range(100):
            if len(starts) >= 3:
                break
            threading.Event().wait(0.05)
        s.stop()
        self.assertGreaterEqual(len(starts), 3)
        self.assertGreaterEqual(s.status()["restarts"], 2)

    def test_it_restarts_when_quiet_too_long(self):
        starts = []

        def command():
            starts.append(1)
            return fake([], then_sleep=30)

        s = RelayStream(command, lambda e: None, quiet_secs=0.2, backoff_secs=0.05)
        s.start()
        for _ in range(100):
            if len(starts) >= 2:
                break
            threading.Event().wait(0.05)
        s.stop()
        self.assertGreaterEqual(len(starts), 2)

    def test_nak_events_reads_a_one_shot_query(self):
        self.assertEqual([e["id"] for e in nak_events(fake(LINES))], ["1", "2"])


if __name__ == "__main__":
    unittest.main()
