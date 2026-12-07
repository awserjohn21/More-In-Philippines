import unittest
from datetime import datetime, timedelta, timezone

from deploymon.docker import Docker, cpu_percent, mem_used, is_leftover, summarize

NOW = datetime(2026, 11, 25, 10, 0, tzinfo=timezone.utc)


def stats(total, pre_total, system, pre_system, cpus=16, usage=600, inactive=100, limit=1000):
    return {"cpu_stats": {"cpu_usage": {"total_usage": total}, "system_cpu_usage": system, "online_cpus": cpus},
            "precpu_stats": {"cpu_usage": {"total_usage": pre_total}, "system_cpu_usage": pre_system},
            "memory_stats": {"usage": usage, "limit": limit, "stats": {"inactive_file": inactive}}}


def container(name, state="running", hours=5, status="Up 5 hours", project=None, image="img:1"):
    labels = {"com.docker.compose.project": project} if project else {}
    return {"Id": name + "-id", "Names": ["/" + name], "Image": image, "State": state, "Status": status,
            "Created": int((NOW - timedelta(hours=hours)).timestamp()), "Labels": labels}


class Numbers(unittest.TestCase):
    def test_cpu_is_a_share_of_one_core_like_docker_stats(self):
        self.assertAlmostEqual(cpu_percent(stats(200, 100, 2000, 1000, cpus=16)), 160.0)

    def test_cpu_without_a_previous_sample_is_unknown(self):
        self.assertIsNone(cpu_percent(stats(200, 100, 1000, 1000)))
        self.assertIsNone(cpu_percent({}))

    def test_memory_leaves_out_the_page_cache(self):
        self.assertEqual(mem_used(stats(0, 0, 0, 0, usage=600, inactive=100)), 500)
        self.assertEqual(mem_used({"memory_stats": {"usage": 600, "stats": {"total_inactive_file": 50}}}), 550)
        self.assertIsNone(mem_used({}))


class Leftovers(unittest.TestCase):
    def test_a_stopped_ci_container_older_than_an_hour_is_left_over(self):
        self.assertTrue(is_leftover(container("ci-abc-paywall-1", "exited", hours=3), NOW))
        self.assertTrue(is_leftover(container("buildx_buildkit_builder0", "created", hours=30), NOW))

    def test_running_new_or_unrelated_containers_are_not(self):
        self.assertFalse(is_leftover(container("ci-abc-paywall-1", "running", hours=3), NOW))
        self.assertFalse(is_leftover(container("ci-abc-paywall-1", "exited", hours=0.5), NOW))
        self.assertFalse(is_leftover(container("postgres", "exited", hours=30), NOW))


class Summary(unittest.TestCase):
    def test_counts_names_and_health(self):
        cs = [container("monitor", project="deploy-monitor", status="Up 2 hours (healthy)"),
              container("ci-x-paywall-1", "exited", hours=4, status="Exited (0) 4 hours ago"),
              container("other", "exited", hours=4, status="Exited (1) 4 hours ago")]
        s = summarize(cs, {"monitor-id": stats(200, 100, 2000, 1000)}, NOW)
        self.assertEqual((s["running"], s["stopped"], s["leftover"]), (1, 2, 1))
        mon = s["containers"][0]
        self.assertEqual((mon["name"], mon["project"], mon["health"], mon["cpu_pct"], mon["mem_bytes"]),
                         ("monitor", "deploy-monitor", "healthy", 160.0, 500))
        self.assertEqual([c["name"] for c in s["containers"] if c["leftover"]], ["ci-x-paywall-1"])

    def test_running_containers_come_first(self):
        s = summarize([container("b", "exited", hours=4), container("a")], {}, NOW)
        self.assertEqual([c["name"] for c in s["containers"]], ["a", "b"])


class Client(unittest.TestCase):
    def test_reads_containers_then_stats_of_the_running_ones(self):
        asked = []

        def get(path):
            asked.append(path)
            if path.startswith("/containers/json"):
                return [container("a"), container("b", "exited", hours=4)]
            return stats(200, 100, 2000, 1000)

        s = Docker(get=get).snapshot(NOW)
        self.assertTrue(s["ok"])
        self.assertEqual(asked, ["/containers/json?all=1", "/containers/a-id/stats?stream=false"])
        self.assertEqual(s["containers"][0]["cpu_pct"], 160.0)

    def test_an_unreachable_proxy_is_reported_not_raised(self):
        def get(path):
            raise OSError("connection refused")

        s = Docker(get=get).snapshot(NOW)
        self.assertFalse(s["ok"])
        self.assertIn("connection refused", s["error"])

    def test_one_containers_stats_failing_leaves_the_rest(self):
        def get(path):
            if path.startswith("/containers/json"):
                return [container("a"), container("b")]
            if "a-id" in path:
                raise OSError("gone")
            return stats(200, 100, 2000, 1000)

        s = Docker(get=get).snapshot(NOW)
        by = {c["name"]: c for c in s["containers"]}
        self.assertIsNone(by["a"]["cpu_pct"])
        self.assertEqual(by["b"]["cpu_pct"], 160.0)


if __name__ == "__main__":
    unittest.main()
