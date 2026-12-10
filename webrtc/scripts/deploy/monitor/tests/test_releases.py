import subprocess
import unittest

from deploymon import releases
from deploymon.releases import list_versions, merge, registry_tags

URL = "https://asia-southeast1-docker.pkg.dev/v2/moreinlaw-public-images/moreinlaw/"
A, B, C = "a" * 40, "b" * 40, "c" * 40


def ref(tag, sha, subject, date, annotated=False):
    # Fields as list_versions asks for-each-ref for them, NUL-separated.
    if annotated:
        return "\x00".join([tag, "tag", "f" * 40, sha, "tag message", subject, date])
    return "\x00".join([tag, "commit", sha, "", subject, "", date])


class FakeRepo:
    def __init__(self, refs, with_setup=()):
        self.refs = refs
        self.with_setup = set(with_setup)
        self.calls = []

    def git(self, *args, timeout=60):
        self.calls.append(args)
        if args[0] == "for-each-ref":
            return "\n".join(self.refs) + "\n"
        if args[0] == "ls-tree":
            return "webrtc/Dockerfile.setup\n" if args[-2] in self.with_setup else ""
        raise AssertionError(f"unexpected git {args}")


def tags_list(tags, latest_with=None):
    manifest = {"sha256:" + "1" * 64: {"tag": [t for t in tags if t != latest_with]}}
    if latest_with:
        manifest["sha256:" + "2" * 64] = {"tag": [latest_with, "latest"]}
    return {"tags": [*tags, *(["latest"] if latest_with else [])], "manifest": manifest}


class Versions(unittest.TestCase):
    def test_keeps_only_semver_v_tags(self):
        repo = FakeRepo([
            ref("v1.0.0-rc.1", A, "rc", "2026-12-09T10:00:00+08:00"),
            ref("v0.9", B, "short", "2026-12-08T10:00:00+08:00"),
            ref("vfoo", B, "junk", "2026-12-08T10:00:00+08:00"),
            ref("v0.9.15", C, "Relay over 443", "2026-12-07T10:00:00+08:00", annotated=True),
        ], with_setup={A, C})
        got = list_versions(repo)
        self.assertEqual([v["tag"] for v in got], ["v1.0.0-rc.1", "v0.9.15"])
        self.assertTrue(got[0]["prerelease"])
        self.assertFalse(got[1]["prerelease"])
        # An annotated tag reports its commit's subject and SHA, not the tag object's.
        self.assertEqual((got[1]["sha"], got[1]["subject"]), (C, "Relay over 443"))
        # test-v tags never reach the list: only refs/tags/v* is asked for.
        self.assertIn("refs/tags/v*", repo.calls[0])

    def test_a_tag_without_dockerfile_setup_is_not_publishable(self):
        repo = FakeRepo([ref("v0.9.12", A, "old", "2026-11-20T10:00:00+08:00")])
        self.assertFalse(list_versions(repo)[0]["publishable"])

    def test_publishable_is_asked_once_per_commit(self):
        repo = FakeRepo([ref("v0.9.15", A, "x", "2026-12-07T10:00:00+08:00")], with_setup={A})
        cache = {}
        list_versions(repo, cache)
        list_versions(repo, cache)
        self.assertEqual(sum(1 for c in repo.calls if c[0] == "ls-tree"), 1)

    def test_state_lists_newest_first(self):
        repo = FakeRepo([
            ref("v0.9.14", A, "older", "2026-12-01T10:00:00+08:00"),
            ref("v0.9.15", B, "newer", "2026-12-07T10:00:00+08:00"),
        ], with_setup={A, B})
        self.assertEqual([v["tag"] for v in list_versions(repo)], ["v0.9.15", "v0.9.14"])


class Registry(unittest.TestCase):
    def test_published_and_latest_from_tags_list(self):
        seen = []

        def get_json(url, timeout=10):
            seen.append(url)
            return tags_list(["v0.9.14", "v0.9.15", "v1.0.0-rc.1"], latest_with="v0.9.15")

        reg = registry_tags(URL, get_json=get_json)
        self.assertEqual(seen, [URL + "setup/tags/list"])
        self.assertEqual(reg["latest"], "v0.9.15")
        self.assertIn("v0.9.14", reg["tags"])

    def test_no_latest_tag_gives_none(self):
        reg = registry_tags(URL, get_json=lambda url, timeout=10: tags_list(["v0.0.0-standard-test.1"]))
        self.assertIsNone(reg["latest"])
        self.assertEqual(reg["tags"], {"v0.0.0-standard-test.1"})

    def test_without_the_manifest_map_latest_is_found_by_digest(self):
        digests = {"latest": "sha256:9", "v0.9.15": "sha256:9", "v0.9.14": "sha256:8"}
        reg = registry_tags(URL, get_json=lambda url, timeout=10: {"tags": ["v0.9.14", "v0.9.15", "latest"]},
                            head_digest=lambda url, tag, timeout=10: digests[tag])
        self.assertEqual(reg["latest"], "v0.9.15")


class Merge(unittest.TestCase):
    versions = [
        {"tag": "v0.9.15", "sha": B, "subject": "new", "date": "2026-12-07T10:00:00+08:00",
         "prerelease": False, "publishable": True},
        {"tag": "v0.9.14", "sha": A, "subject": "old", "date": "2026-12-01T10:00:00+08:00",
         "prerelease": False, "publishable": True},
    ]

    def test_marks_published_and_latest(self):
        out = merge(self.versions, {"tags": {"v0.9.14", "latest"}, "latest": "v0.9.14"}, URL)
        rows = {v["tag"]: v for v in out["versions"]}
        self.assertFalse(rows["v0.9.15"]["published"])
        self.assertTrue(rows["v0.9.14"]["published"])
        self.assertTrue(rows["v0.9.14"]["latest"])
        self.assertEqual(out["latest"], "v0.9.14")
        self.assertEqual(out["registry"], "asia-southeast1-docker.pkg.dev/moreinlaw-public-images/moreinlaw")

    def rows(self, n, publishable=lambda i: True):
        return [{"tag": f"v1.0.{n - i}", "sha": A, "subject": "s", "date": None, "prerelease": False,
                 "publishable": publishable(i)} for i in range(n)]

    def test_hides_versions_made_before_the_standard_setup(self):
        rows = self.rows(3, publishable=lambda i: i == 0)
        out = merge(rows, {"tags": set(), "latest": None}, URL)
        self.assertEqual([v["tag"] for v in out["versions"]], ["v1.0.3"])

    def test_shows_the_newest_four(self):
        out = merge(self.rows(6), {"tags": set(), "latest": None}, URL)
        self.assertEqual([v["tag"] for v in out["versions"]], ["v1.0.6", "v1.0.5", "v1.0.4", "v1.0.3"])

    def test_the_setup_latest_row_stays_beyond_the_four(self):
        out = merge(self.rows(6), {"tags": {"v1.0.1", "latest"}, "latest": "v1.0.1"}, URL)
        self.assertEqual([v["tag"] for v in out["versions"]], ["v1.0.6", "v1.0.5", "v1.0.4", "v1.0.3", "v1.0.1"])
        self.assertTrue(out["versions"][-1]["latest"])

    def test_registry_down_gives_unknown_not_false(self):
        out = merge(self.versions, None, URL, error="public registry: timed out")
        self.assertEqual([v["published"] for v in out["versions"]], [None, None])
        self.assertIsNone(out["latest"])
        self.assertEqual(out["error"], "public registry: timed out")


class Watcher(unittest.TestCase):
    def test_a_failed_tag_read_keeps_the_last_good_list(self):
        repo = FakeRepo([ref("v0.9.15", A, "x", "2026-12-07T10:00:00+08:00")], with_setup={A})
        w = releases.ReleasesWatcher(repo, URL, 600, get_json=lambda url, timeout=10: tags_list([]))
        w.poll()
        self.assertEqual(len(w.state["versions"]), 1)

        def broken(*args, timeout=60):
            raise subprocess.CalledProcessError(128, "git")
        repo.git = broken
        w.poll()
        self.assertEqual(len(w.state["versions"]), 1)
        self.assertIn("tags", w.state["error"])


if __name__ == "__main__":
    unittest.main()
