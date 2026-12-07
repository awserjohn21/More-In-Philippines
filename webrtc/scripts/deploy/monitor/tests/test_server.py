import contextlib
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from deploymon.actions import Refused
from deploymon.connection import RecheckRefused
from deploymon.server import ActionWorld, Hub, handler_for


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


class ActionWorldTest(unittest.TestCase):
    def test_maintainers_are_those_of_the_configured_owners_repository(self):
        m = type("M", (), {})()
        m.repo_owners = {"MoreInLaw-Online": "own"}
        m.maintainers = {("own", "MoreInLaw-Online"): {"me"}, ("someone-else", "MoreInLaw-Online"): {"them"}}
        world = ActionWorld(m)
        self.assertEqual(world.maintainers("MoreInLaw-Online"), {"me"})
        # Not monitored: nobody may act on it, rather than "not read yet".
        self.assertEqual(world.maintainers("autodrafter-test"), frozenset())
        m.maintainers = {}
        self.assertIsNone(world.maintainers("MoreInLaw-Online"))

    def test_the_page_gets_each_repositorys_maintainers_by_label_or_none_before_they_are_read(self):
        m = type("M", (), {})()
        m.repo_owners = {"MoreInLaw-Online": "own", "MoreInLaw-Offline": "own"}
        m.maintainers = {("own", "MoreInLaw-Online"): {"b", "a"}}
        got = ActionWorld(m).by_label({"MoreInLaw-Online": "Online", "MoreInLaw-Offline": "Offline"})
        self.assertEqual(got, {"Online": ["a", "b"], "Offline": None})


class FakeActions:
    def __init__(self):
        self.calls = []

    def handle(self, name, header, url, body):
        self.calls.append((name, header, url, body))
        if not header:
            raise Refused(401, "auth_missing", "Sign the request with your Nostr extension.")
        return {"runs": ["r1"], "skipped": 0}

    def retry_template(self, run_id):
        if run_id != "r1":
            raise Refused(409, "not_retryable", "Only a finished run that did not pass can be retried.")
        return {"kind": 9840, "content": "", "tags": [["c", "abc"]]}

    def retry(self, body):
        self.calls.append(("retry", None, None, body))
        return {"run": "r1", "trigger": "f1", "relays": 2}


class FakeMonitor:
    def __init__(self):
        self.hub = Hub()
        self.hub.publish({"hello": "world"})
        self.actions = FakeActions()

    def job_steps(self, run, job):
        return [{"name": "Install", "state": "success", "secs": 1.0, "lines": ["ok"]}] if (run, job) == ("r1", "build") else None

    def connection_live(self):
        return {"paths": {"ci": ["down"], "deploy": ["up"]}, "live_at": "2026-11-11T09:00:00+08:00"}

    def connection_recheck(self, what):
        if what == "speed":
            raise RecheckRefused("too_soon", "Wait 5 minutes between speed tests.", retry_in=120)
        if what == "relays":
            return {"live_at": "2026-11-11T09:00:10+08:00"}
        raise KeyError(what)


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

    def test_a_built_asset_is_served_with_its_type(self):
        with self.static_dir() as d:
            (d / "assets" / "index-Ab1.js").write_text("ok()")
            with urllib.request.urlopen(f"{self.base}/assets/index-Ab1.js", timeout=5) as r:
                self.assertEqual(r.read(), b"ok()")
                self.assertTrue(r.headers["Content-Type"].startswith("text/javascript"))
                self.assertIn("immutable", r.headers["Cache-Control"])

    def test_an_asset_path_cannot_climb_out_of_the_folder(self):
        with self.static_dir() as d:
            (d / "secret.txt").write_text("no")
            for path in ("/assets/../secret.txt", "/assets/..%2Fsecret.txt", "/assets/.hidden", "/assets/missing.js"):
                with self.assertRaises(urllib.error.HTTPError, msg=path) as e:
                    urllib.request.urlopen(f"{self.base}{path}", timeout=5)
                self.assertEqual(e.exception.code, 404, path)

    @contextlib.contextmanager
    def static_dir(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            (d / "assets").mkdir()
            with mock.patch("deploymon.server.STATIC", d):
                yield d

    def test_the_health_endpoint_is_gone(self):
        with self.assertRaises(urllib.error.HTTPError) as e:
            self.get_json("/api/health")
        self.assertEqual(e.exception.code, 404)

    def test_the_seven_day_connection_series_is_gone(self):
        with self.assertRaises(urllib.error.HTTPError) as e:
            self.get_json("/api/connection")
        self.assertEqual(e.exception.code, 404)

    def test_connection_live_returns_the_checked_now_summary(self):
        self.assertEqual(self.get_json("/api/connection/live")["paths"], {"ci": ["down"], "deploy": ["up"]})

    def post(self, path, body, headers=None):
        req = urllib.request.Request(f"{self.base}{path}", data=body, method="POST", headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)

    def test_relay_recheck_returns_the_summary(self):
        self.assertEqual(self.post("/api/connection/recheck/relays", b""),
                         (200, {"live_at": "2026-11-11T09:00:10+08:00"}))

    def test_a_refused_recheck_answers_429_with_when_to_retry(self):
        self.assertEqual(self.post("/api/connection/recheck/speed", b""),
                         (429, {"error": "Wait 5 minutes between speed tests.", "code": "too_soon",
                                "details": {"retry_in": 120}}))

    def test_an_unknown_recheck_is_not_found(self):
        self.assertEqual(self.post("/api/connection/recheck/everything", b"")[0], 404)

    def test_the_retry_template_is_served_for_a_failed_run(self):
        self.assertEqual(self.get_json("/api/actions/retry-template?run=r1")["kind"], 9840)
        with self.assertRaises(urllib.error.HTTPError) as e:
            self.get_json("/api/actions/retry-template?run=r2")
        self.assertEqual((e.exception.code, json.load(e.exception)["code"]), (409, "not_retryable"))

    def test_a_retry_needs_no_authorization_header(self):
        status, body = self.post("/api/actions/retry", b'{"run":"r1","event":{}}')
        self.assertEqual((status, body["trigger"]), (202, "f1"))
        self.assertEqual(self.monitor.actions.calls[-1], ("retry", None, None, b'{"run":"r1","event":{}}'))

    def test_a_signed_action_is_accepted_with_202(self):
        status, body = self.post("/api/actions/cancel", b'{"run":"r1"}', {"Authorization": "Nostr abc"})
        self.assertEqual((status, body), (202, {"runs": ["r1"], "skipped": 0}))
        name, header, url, raw = self.monitor.actions.calls[0]
        self.assertEqual((name, header, raw), ("cancel", "Nostr abc", b'{"run":"r1"}'))
        # The browser signs the URL it sees, so the monitor rebuilds it from the Host header.
        self.assertEqual(url, f"{self.base}/api/actions/cancel")

    def test_a_signed_action_behind_the_https_proxy_keeps_the_https_url(self):
        self.post("/api/actions/cancel", b'{"run":"r1"}', {"Authorization": "Nostr abc", "X-Forwarded-Proto": "https"})
        self.assertEqual(self.monitor.actions.calls[0][2], self.base.replace("http://", "https://", 1) + "/api/actions/cancel")

    def test_a_refused_action_answers_with_the_error_shape(self):
        status, body = self.post("/api/actions/cancel", b"{}")
        self.assertEqual(status, 401)
        self.assertEqual(body, {"error": "Sign the request with your Nostr extension.", "code": "auth_missing", "details": None})

    def test_an_oversized_body_is_refused_unread(self):
        status, body = self.post("/api/actions/cancel", b"x" * 5000, {"Authorization": "Nostr abc"})
        self.assertEqual((status, body["code"]), (413, "too_large"))
        self.assertEqual(self.monitor.actions.calls, [])

    def test_post_elsewhere_is_a_404(self):
        self.assertEqual(self.post("/api/state", b"{}")[0], 404)

    @staticmethod
    def next_data(r):
        while True:
            line = r.readline().decode()
            if line.startswith("data: "):
                return line[6:]


if __name__ == "__main__":
    unittest.main()