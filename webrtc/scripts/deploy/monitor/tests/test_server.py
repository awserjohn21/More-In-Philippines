import json
import threading
import unittest
import urllib.request
from http.server import ThreadingHTTPServer

from deploymon.server import Hub, handler_for


class HubTest(unittest.TestCase):
    def test_wait_returns_at_once_when_behind(self):
        hub = Hub()
        hub.publish({"a": 1})
        version, body = hub.wait(0, timeout=0.01)
        self.assertEqual(version, 1)
        self.assertEqual(json.loads(body), {"a": 1})

    def test_wait_times_out_with_nothing_new(self):
        hub = Hub()
        hub.publish({"a": 1})
        self.assertEqual(hub.wait(1, timeout=0.05), (1, None))

    def test_the_same_state_is_not_published_twice(self):
        hub = Hub()
        hub.publish({"a": 1})
        hub.publish({"a": 1})
        self.assertEqual(hub.version, 1)

    def test_a_waiter_wakes_on_publish(self):
        hub = Hub()
        got = []
        t = threading.Thread(target=lambda: got.append(hub.wait(0, timeout=5)))
        t.start()
        hub.publish({"b": 2})
        t.join(5)
        self.assertEqual(json.loads(got[0][1]), {"b": 2})


class FakeMonitor:
    def __init__(self):
        self.hub = Hub()
        self.hub.publish({"hello": "world"})

    def job_steps(self, run, job):
        return [{"name": "Install", "state": "success", "secs": 1.0, "lines": ["ok"]}] if (run, job) == ("r1", "build") else None

    def health(self):
        return {"test": [{"key": "api"}], "production": None}


class Endpoints(unittest.TestCase):
    def setUp(self):
        self.monitor = FakeMonitor()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler_for(self.monitor))
        self.httpd.daemon_threads = True
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.httpd.server_address[1]}"

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()

    def test_state(self):
        with urllib.request.urlopen(f"{self.base}/api/state", timeout=5) as r:
            self.assertEqual(json.load(r), {"hello": "world"})

    def test_stream_sends_the_state_then_each_change(self):
        with urllib.request.urlopen(f"{self.base}/api/stream", timeout=5) as r:
            self.assertEqual(r.headers["Content-Type"], "text/event-stream")
            self.assertEqual(json.loads(self.next_data(r)), {"hello": "world"})
            self.monitor.hub.publish({"hello": "again"})
            self.assertEqual(json.loads(self.next_data(r)), {"hello": "again"})

    def get_json(self, path):
        with urllib.request.urlopen(f"{self.base}{path}", timeout=5) as r:
            return json.load(r)

    def test_job_log_returns_the_jobs_steps(self):
        self.assertEqual(self.get_json("/api/job-log?run=r1&job=build")["steps"][0]["name"], "Install")

    def test_an_unknown_job_log_is_null(self):
        self.assertEqual(self.get_json("/api/job-log?run=r1&job=nope"), {"steps": None})
        self.assertEqual(self.get_json("/api/job-log"), {"steps": None})

    def test_health_returns_both_servers_parts(self):
        self.assertEqual(self.get_json("/api/health"), {"test": [{"key": "api"}], "production": None})

    @staticmethod
    def next_data(r):
        while True:
            line = r.readline().decode()
            if line.startswith("data: "):
                return line[6:]


if __name__ == "__main__":
    unittest.main()
