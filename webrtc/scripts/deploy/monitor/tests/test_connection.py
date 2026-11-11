import json
import subprocess
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from deploymon.connection import Connection, ConnectionLog, RecheckRefused, judge, parse_curl, speedtest_due

NOW = datetime(2026, 11, 9, 10, 0, tzinfo=timezone.utc)


def sample(target, minutes_ago, ok=True, **metrics):
    return {"at": (NOW - timedelta(minutes=minutes_ago)).isoformat(), "target": target, "ok": ok, **metrics}


class ParseCurlTest(unittest.TestCase):
    # http_code namelookup pretransfer starttransfer total size_download size_upload
    def test_download_speed_counts_only_the_body_transfer(self):
        s = parse_curl("200 0.020 0.300 0.520 10.520 10000000 0", 0, "", direction="down")
        self.assertTrue(s["ok"])
        self.assertEqual(s["dns_ms"], 20)
        self.assertEqual(s["ms"], 500)
        self.assertAlmostEqual(s["mbps"], 8.0)

    def test_upload_speed_runs_from_the_end_of_the_handshake(self):
        s = parse_curl("200 0.010 0.210 4.200 4.210 0 2000000", 0, "", direction="up")
        self.assertAlmostEqual(s["mbps"], 4.0)
        self.assertEqual(s["ms"], 200)

    def test_a_timed_out_transfer_still_measures_what_it_moved(self):
        s = parse_curl("100 0.010 0.210 0.000 30.210 0 450000", 28, "curl: (28) Operation timed out", direction="up")
        self.assertTrue(s["ok"])
        self.assertAlmostEqual(s["mbps"], 0.12)

    def test_a_relay_answer_has_a_response_time_and_no_speed(self):
        s = parse_curl("200 5.006 5.200 5.410 5.411 817 0", 0, "")
        self.assertEqual(s["dns_ms"], 5006)
        self.assertEqual(s["ms"], 404)
        self.assertNotIn("mbps", s)

    def test_a_failure_is_a_failure_not_zero(self):
        s = parse_curl("000 0.000 0.000 0.000 10.001 0 0", 6, "curl: (6) Could not resolve host: nos.lol")
        self.assertFalse(s["ok"])
        self.assertEqual(s["error"], "Could not resolve host: nos.lol")
        self.assertNotIn("ms", s)

    def test_an_http_error_is_a_failure(self):
        s = parse_curl("503 0.010 0.100 0.200 0.200 20 0", 0, "")
        self.assertFalse(s["ok"])
        self.assertEqual(s["error"], "HTTP 503")

    def test_garbage_output_is_a_failure(self):
        self.assertFalse(parse_curl("", 2, "")["ok"])


class NormalTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.log = ConnectionLog(Path(self.dir.name) / "connection.json")

    def tearDown(self):
        self.dir.cleanup()

    def test_no_normal_before_enough_samples(self):
        for i in range(5):
            self.log.add(sample("down", i * 30, mbps=8.0))
        self.assertIsNone(self.log.normal("down", "mbps", NOW))

    def test_normal_is_the_median_with_failures_left_out(self):
        for i, v in enumerate([5, 6, 7, 8, 9, 10]):
            self.log.add(sample("down", i * 30, mbps=float(v)))
        for i in range(4):
            self.log.add(sample("down", 200 + i, ok=False, error="timed out"))
        n = self.log.normal("down", "mbps", NOW)
        self.assertEqual(n["median"], 7.5)
        self.assertEqual(n["count"], 6)
        self.assertLessEqual(n["low"], n["median"])
        self.assertGreaterEqual(n["high"], n["median"])

    def test_normal_uses_only_the_last_seven_days(self):
        for i in range(6):
            self.log.add(sample("down", 8 * 24 * 60 + i, mbps=100.0))
        for i in range(6):
            self.log.add(sample("down", i, mbps=4.0))
        self.assertEqual(self.log.normal("down", "mbps", NOW)["median"], 4.0)

    def test_trim_drops_samples_older_than_thirty_days(self):
        self.log.add(sample("down", 31 * 24 * 60, mbps=1.0))
        self.log.add(sample("down", 10, mbps=2.0))
        self.log.trim(NOW)
        self.assertEqual([s["mbps"] for s in self.log.samples], [2.0])

    def test_saved_samples_survive_a_restart(self):
        self.log.add(sample("down", 1, mbps=3.0))
        self.log.save()
        again = ConnectionLog(Path(self.dir.name) / "connection.json")
        self.assertEqual(again.samples[0]["mbps"], 3.0)

    def test_an_unreadable_file_starts_empty(self):
        path = Path(self.dir.name) / "bad.json"
        path.write_text("{not json")
        self.assertEqual(ConnectionLog(path).samples, [])


class JudgeTest(unittest.TestCase):
    normal_speed = {"median": 8.0, "low": 6.0, "high": 9.0, "count": 20}
    normal_ms = {"median": 400, "low": 300, "high": 600, "count": 20}

    def test_unknown_without_samples(self):
        self.assertEqual(judge([], None, "mbps"), "unknown")

    def test_new_without_a_normal(self):
        self.assertEqual(judge([sample("down", 0, mbps=8.0)], None, "mbps"), "new")

    def test_speed_below_half_of_normal_is_slow(self):
        self.assertEqual(judge([sample("down", 0, mbps=3.9)], self.normal_speed, "mbps"), "slow")
        self.assertEqual(judge([sample("down", 0, mbps=4.1)], self.normal_speed, "mbps"), "ok")

    def test_response_time_over_twice_normal_is_slow(self):
        self.assertEqual(judge([sample("r", 0, ms=900)], self.normal_ms, "ms"), "slow")
        self.assertEqual(judge([sample("r", 0, ms=790)], self.normal_ms, "ms"), "ok")

    def test_a_small_absolute_rise_is_not_slow(self):
        quick = {"median": 50, "low": 40, "high": 60, "count": 20}
        self.assertEqual(judge([sample("r", 0, ms=200)], quick, "ms"), "ok")

    def test_one_failure_after_a_success_is_not_down_yet(self):
        recent = [sample("r", 5, ms=400), sample("r", 0, ok=False, error="timed out")]
        self.assertEqual(judge(recent, self.normal_ms, "ms"), "ok")

    def test_two_failures_in_a_row_are_down(self):
        recent = [sample("r", 5, ok=False, error="x"), sample("r", 0, ok=False, error="x")]
        self.assertEqual(judge(recent, self.normal_ms, "ms"), "down")


class SpeedtestDueTest(unittest.TestCase):
    def test_due_when_never_run(self):
        self.assertTrue(speedtest_due(None, NOW, 1800, busy=False))

    def test_not_due_inside_the_interval(self):
        self.assertFalse(speedtest_due(NOW - timedelta(minutes=10), NOW, 1800, busy=False))

    def test_due_after_the_interval(self):
        self.assertTrue(speedtest_due(NOW - timedelta(minutes=31), NOW, 1800, busy=False))

    def test_never_while_ci_or_a_deploy_runs(self):
        self.assertFalse(speedtest_due(None, NOW, 1800, busy=True))
        self.assertFalse(speedtest_due(NOW - timedelta(days=1), NOW, 1800, busy=True))


class FakeCurl:
    """Answers each curl by URL; a URL mapped to an exception raises it, as a hung curl does."""

    def __init__(self, answers):
        self.answers = answers
        self.calls = []

    def __call__(self, args, **kw):
        url = args[-1]
        self.calls.append(url)
        for key, answer in self.answers.items():
            if key in url:
                if isinstance(answer, Exception):
                    raise answer
                out, code = answer
                return subprocess.CompletedProcess(args, code, out, "curl: (7) Failed to connect" if code else "")
        return subprocess.CompletedProcess(args, 7, "000 0 0 0 0 0 0", "curl: (7) Failed to connect")


REGISTRY = "https://registry.example/v2/"
GIT = "https://relay.ngit.dev/npub1x/MoreInLaw-Online.git"


def connection(tmp, run):
    return Connection(Path(tmp) / "connection.json", relays=["wss://relay.ngit.dev", "wss://nos.lol/"],
                      git_urls=[GIT], down_url="https://speed.example/__down?bytes=10000000",
                      up_url="https://speed.example/__up", up_bytes=2000000, speedtest_every=1800, run=run,
                      ci_relays=["wss://relay.ngit.dev"], registry_url=REGISTRY, live_every=30)


OK_RELAY = ("200 0.010 0.200 0.400 0.401 800 0", 0)
OK_DOWN = ("200 0.010 0.200 0.300 10.300 10000000 0", 0)
OK_UP = ("200 0.010 0.200 4.200 4.210 0 2000000", 0)
REGISTRY_401 = ("401 0.010 0.200 0.400 0.401 120 0", 0)


class ConnectionRoundTest(unittest.TestCase):
    def test_a_round_probes_every_relay_and_git_server_and_runs_the_due_speedtest(self):
        with tempfile.TemporaryDirectory() as tmp:
            curl = FakeCurl({"relay.ngit.dev": OK_RELAY, "nos.lol": OK_RELAY, "__down": OK_DOWN, "__up": OK_UP})
            c = connection(tmp, curl)
            c.round(NOW, busy=False)
            targets = {s["target"] for s in c.log.samples}
            self.assertEqual(targets, {"relay:wss://relay.ngit.dev", "relay:wss://nos.lol/", f"git:{GIT}",
                                       f"registry:{REGISTRY}", "down", "up"})
            self.assertTrue((Path(tmp) / "connection.json").exists())

    def test_a_busy_round_skips_the_speedtest_but_still_probes_relays(self):
        with tempfile.TemporaryDirectory() as tmp:
            curl = FakeCurl({"relay.ngit.dev": OK_RELAY, "nos.lol": OK_RELAY, "__down": OK_DOWN, "__up": OK_UP})
            c = connection(tmp, curl)
            c.round(NOW, busy=True)
            self.assertFalse(any("speed.example" in u for u in curl.calls))
            self.assertTrue(c.waiting_for_quiet)
            self.assertIn("relay:wss://nos.lol/", {s["target"] for s in c.log.samples})

    def test_one_probe_failing_does_not_stop_the_others(self):
        with tempfile.TemporaryDirectory() as tmp:
            curl = FakeCurl({"relay.ngit.dev": subprocess.TimeoutExpired("curl", 15), "nos.lol": OK_RELAY,
                             "__down": OK_DOWN, "__up": OK_UP})
            c = connection(tmp, curl)
            c.round(NOW, busy=False)
            by = {s["target"]: s for s in c.log.samples}
            self.assertFalse(by["relay:wss://relay.ngit.dev"]["ok"])
            self.assertTrue(by["relay:wss://nos.lol/"]["ok"])
            self.assertTrue(by["down"]["ok"])

    def test_the_speedtest_is_not_repeated_inside_its_interval(self):
        with tempfile.TemporaryDirectory() as tmp:
            curl = FakeCurl({"relay.ngit.dev": OK_RELAY, "nos.lol": OK_RELAY, "__down": OK_DOWN, "__up": OK_UP})
            c = connection(tmp, curl)
            c.round(NOW, busy=False)
            c.round(NOW + timedelta(minutes=5), busy=False)
            self.assertEqual(sum("__down" in u for u in curl.calls), 1)

    def test_the_last_speedtest_is_remembered_across_a_restart(self):
        with tempfile.TemporaryDirectory() as tmp:
            curl = FakeCurl({"relay.ngit.dev": OK_RELAY, "nos.lol": OK_RELAY, "__down": OK_DOWN, "__up": OK_UP})
            connection(tmp, curl).round(NOW, busy=False)
            again = connection(tmp, curl)
            again.round(NOW + timedelta(minutes=5), busy=False)
            self.assertEqual(sum("__down" in u for u in curl.calls), 1)


class SummaryTest(unittest.TestCase):
    def build(self, tmp, samples):
        c = connection(tmp, FakeCurl({}))
        for s in samples:
            c.log.add(s)
        return c.summary(NOW)

    def test_summary_names_each_relay_by_host_and_gives_latest_and_normal(self):
        with tempfile.TemporaryDirectory() as tmp:
            samples = [sample("relay:wss://nos.lol/", i * 5, ms=400 + i) for i in reversed(range(8))]
            s = self.build(tmp, samples)
            nos = next(r for r in s["relays"] if r["target"] == "relay:wss://nos.lol/")
            self.assertEqual(nos["name"], "nos.lol")
            self.assertEqual(nos["latest"]["ms"], 400)
            self.assertEqual(nos["status"], "ok")
            self.assertIsNotNone(nos["normal"])

    def test_a_slow_internet_warns_with_the_numbers(self):
        with tempfile.TemporaryDirectory() as tmp:
            samples = [sample("down", 60 + i * 30, mbps=8.0) for i in range(8)] + [sample("down", 0, mbps=2.0)]
            s = self.build(tmp, samples)
            self.assertEqual(s["internet"]["down"]["status"], "slow")
            text = " ".join(w["text"] for w in s["warnings"])
            self.assertIn("slower than usual", text)
            self.assertIn("2.0 Mbps", text)
            self.assertIn("8.0 Mbps", text)

    def test_the_speed_tests_response_time_has_its_own_normal(self):
        with tempfile.TemporaryDirectory() as tmp:
            samples = [sample("down", 300 - i * 30, mbps=8.0, ms=200 + i) for i in range(8)]
            latency = self.build(tmp, samples)["internet"]["latency"]
            self.assertEqual(latency["metric"], "ms")
            self.assertEqual(latency["normal"]["median"], 203.5)

    def test_an_unreachable_relay_warns(self):
        with tempfile.TemporaryDirectory() as tmp:
            samples = [sample("relay:wss://nos.lol/", 5, ok=False, error="Could not resolve host: nos.lol"),
                       sample("relay:wss://nos.lol/", 0, ok=False, error="Could not resolve host: nos.lol")]
            s = self.build(tmp, samples)
            self.assertTrue(any("nos.lol" in w["text"] and "Not answering" in w["text"] for w in s["warnings"]))

    def test_slow_relays_share_one_warning(self):
        with tempfile.TemporaryDirectory() as tmp:
            samples = []
            for relay in ("wss://relay.ngit.dev", "wss://nos.lol/"):
                samples += [sample(f"relay:{relay}", 60 - i * 5, ms=400) for i in range(8)]
                samples.append(sample(f"relay:{relay}", 0, ms=2500))
            warnings = self.build(tmp, samples)["warnings"]
            self.assertEqual(len(warnings), 1)
            self.assertIn("relay.ngit.dev 2.5 s", warnings[0]["text"])
            self.assertIn("nos.lol 2.5 s", warnings[0]["text"])

    def test_a_very_slow_speed_is_not_printed_as_zero(self):
        with tempfile.TemporaryDirectory() as tmp:
            samples = [sample("up", 300 - i * 30, mbps=1.0) for i in range(8)] + [sample("up", 0, mbps=0.04)]
            text = self.build(tmp, samples)["warnings"][0]["text"]
            self.assertIn("0.04 Mbps", text)

    def test_one_miss_after_a_slow_answer_warns_with_the_last_answer(self):
        with tempfile.TemporaryDirectory() as tmp:
            samples = [sample("down", 300 - i * 30, mbps=8.0) for i in range(8)]
            samples += [sample("down", 5, mbps=2.0), sample("down", 0, ok=False, error="timed out")]
            self.assertIn("2.0 Mbps", self.build(tmp, samples)["warnings"][0]["text"])

    def test_no_warnings_with_no_history(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(self.build(tmp, [])["warnings"], [])

    def test_the_summary_is_json(self):
        with tempfile.TemporaryDirectory() as tmp:
            json.dumps(self.build(tmp, [sample("down", 0, mbps=1.0)]))

    def test_series_gives_seven_days_with_failures_as_gaps(self):
        with tempfile.TemporaryDirectory() as tmp:
            c = connection(tmp, FakeCurl({}))
            c.log.add(sample("down", 8 * 24 * 60, mbps=9.0))
            c.log.add(sample("down", 60, mbps=5.0))
            c.log.add(sample("down", 30, ok=False, error="x"))
            series = c.series(NOW)["series"]["down"]
            self.assertEqual([p[1] for p in series], [5.0, None])


class LiveTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.curl = FakeCurl({"relay.ngit.dev": OK_RELAY, "nos.lol": OK_RELAY, "registry.example": REGISTRY_401,
                              "__down": OK_DOWN, "__up": OK_UP})
        self.c = connection(self.tmp.name, self.curl)

    def tearDown(self):
        self.tmp.cleanup()

    def test_live_checks_at_most_once_every_30_seconds(self):
        self.c.live(NOW)
        calls = len(self.curl.calls)
        self.c.live(NOW + timedelta(seconds=20))
        self.assertEqual(len(self.curl.calls), calls)
        self.c.live(NOW + timedelta(seconds=31))
        self.assertEqual(len(self.curl.calls), calls * 2)

    def test_live_checks_relays_git_and_registry_but_never_the_speed_test(self):
        self.c.live(NOW)
        self.assertFalse(any("speed.example" in u for u in self.curl.calls))
        self.assertTrue(any("registry.example" in u for u in self.curl.calls))
        self.assertTrue(any("nos.lol" in u for u in self.curl.calls))
        self.assertTrue(any("info/refs" in u for u in self.curl.calls))

    def test_live_does_not_write_history(self):
        self.c.live(NOW)
        self.assertEqual(self.c.log.samples, [])
        self.assertFalse((Path(self.tmp.name) / "connection.json").exists())

    def test_a_live_answer_is_newer_than_the_last_round(self):
        self.c.log.add(sample("relay:wss://nos.lol/", 4, ms=900))
        s = self.c.live(NOW)
        nos = next(r for r in s["relays"] if r["target"] == "relay:wss://nos.lol/")
        self.assertEqual(nos["latest"]["ms"], 390)
        self.assertEqual(nos["latest"]["at"], NOW.isoformat())

    def test_one_live_miss_keeps_the_answer_before_it_and_two_are_down(self):
        self.c.live(NOW)
        self.curl.answers["nos.lol"] = ("000 0 0 0 0 0 0", 7)
        s = self.c.live(NOW + timedelta(seconds=30))
        self.assertEqual(next(r for r in s["relays"] if r["name"] == "nos.lol")["status"], "new")
        s = self.c.live(NOW + timedelta(seconds=60))
        self.assertEqual(next(r for r in s["relays"] if r["name"] == "nos.lol")["status"], "down")

    def test_the_registrys_401_counts_as_an_answer(self):
        s = self.c.live(NOW)
        self.assertTrue(s["registry"]["latest"]["ok"])
        self.assertEqual(s["registry"]["name"], "registry.example")
        self.assertEqual(s["registry"]["metric"], "ms")

    def test_any_other_registry_error_is_a_failure(self):
        self.curl.answers["registry.example"] = ("503 0.010 0.100 0.200 0.200 20 0", 0)
        self.assertFalse(self.c.live(NOW)["registry"]["latest"]["ok"])

    def test_the_summary_says_when_the_live_check_ran(self):
        self.assertIsNone(self.c.summary(NOW)["live_at"])
        self.assertEqual(self.c.live(NOW)["live_at"], NOW.isoformat())
        self.assertEqual(self.c.summary(NOW)["live_every"], 30)



class RecheckTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.curl = FakeCurl({"relay.ngit.dev": OK_RELAY, "nos.lol": OK_RELAY, "registry.example": REGISTRY_401,
                              "__down": OK_DOWN, "__up": OK_UP})
        self.c = connection(self.tmp.name, self.curl)

    def tearDown(self):
        self.tmp.cleanup()

    def speed_calls(self):
        return [u for u in self.curl.calls if "speed.example" in u]

    def test_relay_recheck_probes_even_right_after_a_live_check(self):
        self.c.live(NOW)
        calls = len(self.curl.calls)
        s = self.c.recheck_relays(NOW + timedelta(seconds=11))
        self.assertEqual(len(self.curl.calls), calls * 2)
        self.assertEqual(s["live_at"], (NOW + timedelta(seconds=11)).isoformat())
        self.assertEqual(self.speed_calls(), [])

    def test_relay_recheck_is_refused_within_10_seconds(self):
        self.c.recheck_relays(NOW)
        calls = len(self.curl.calls)
        with self.assertRaises(RecheckRefused) as e:
            self.c.recheck_relays(NOW + timedelta(seconds=9))
        self.assertEqual((e.exception.code, e.exception.retry_in), ("too_soon", 1))
        self.assertEqual(len(self.curl.calls), calls)
        self.c.recheck_relays(NOW + timedelta(seconds=10))
        self.assertEqual(len(self.curl.calls), calls * 2)

    def test_relay_recheck_does_not_write_history(self):
        self.c.recheck_relays(NOW)
        self.assertEqual(self.c.log.samples, [])

    def test_speed_recheck_runs_and_saves_a_speed_test(self):
        s = self.c.recheck_speed(NOW, busy=False)
        self.assertEqual(len(self.speed_calls()), 2)
        self.assertEqual({x["target"] for x in self.c.log.samples}, {"down", "up"})
        self.assertTrue((Path(self.tmp.name) / "connection.json").exists())
        self.assertEqual(s["internet"]["last_speedtest"], NOW.isoformat())

    def test_speed_recheck_is_refused_while_ci_or_a_deploy_runs(self):
        with self.assertRaises(RecheckRefused) as e:
            self.c.recheck_speed(NOW, busy=True)
        self.assertEqual(e.exception.code, "busy")
        self.assertEqual(self.speed_calls(), [])
        # A refusal for being busy does not use up the five minutes.
        self.c.recheck_speed(NOW + timedelta(seconds=1), busy=False)
        self.assertEqual(len(self.speed_calls()), 2)

    def test_speed_recheck_is_refused_within_5_minutes(self):
        self.c.recheck_speed(NOW, busy=False)
        with self.assertRaises(RecheckRefused) as e:
            self.c.recheck_speed(NOW + timedelta(minutes=4), busy=False)
        self.assertEqual((e.exception.code, e.exception.retry_in), ("too_soon", 60))
        self.assertEqual(len(self.speed_calls()), 2)
        self.c.recheck_speed(NOW + timedelta(minutes=5), busy=False)
        self.assertEqual(len(self.speed_calls()), 4)

    def test_the_summary_says_when_each_button_was_last_pressed(self):
        r = self.c.summary(NOW)["recheck"]
        self.assertEqual(r, {"relays_at": None, "relays_every": 10, "speed_at": None, "speed_every": 300})
        self.c.recheck_relays(NOW)
        self.c.recheck_speed(NOW, busy=False)
        r = self.c.summary(NOW)["recheck"]
        self.assertEqual((r["relays_at"], r["speed_at"]), (NOW.isoformat(), NOW.isoformat()))


class PathsTest(unittest.TestCase):
    def test_ci_and_deploy_list_what_each_reaches(self):
        with tempfile.TemporaryDirectory() as tmp:
            paths = connection(tmp, FakeCurl({})).summary(NOW)["paths"]
            self.assertEqual(paths["ci"], ["down", "up", "relay:wss://relay.ngit.dev", f"git:{GIT}"])
            self.assertEqual(paths["deploy"], ["up", "down", f"registry:{REGISTRY}", f"git:{GIT}",
                                               "relay:wss://relay.ngit.dev"])

    def test_an_unreachable_registry_warns(self):
        with tempfile.TemporaryDirectory() as tmp:
            c = connection(tmp, FakeCurl({}))
            c.log.add(sample(f"registry:{REGISTRY}", 5, ok=False, error="timed out"))
            c.log.add(sample(f"registry:{REGISTRY}", 0, ok=False, error="timed out"))
            text = " ".join(w["text"] for w in c.summary(NOW)["warnings"])
            self.assertIn("registry.example (timed out)", text)


if __name__ == "__main__":
    unittest.main()
