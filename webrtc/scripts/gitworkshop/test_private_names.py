import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import private_names  # noqa: E402

MAPPING = """# a comment, never a pattern
regex:(?i)acme law office==>main-org
regex:(?i)acme==>main-dev
regex:(?<=[\\w/.-])OldApp|OldApp(?=[\\w/-]|\\.\\w)==>New-App
regex:OldApp==>New - App
"""
ALLOW = """# comment
^keep/::.
^src/agent\\.rs$::User-Agent
"""


def git(cwd, *args):
    subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True)


class Repo:
    def __init__(self, files):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        git(self.root, "init", "-q")
        for rel, data in files.items():
            p = self.root / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(data if isinstance(data, bytes) else data.encode())
        git(self.root, "add", "-A")
        (self.root / "mapping.txt").write_text(MAPPING)
        (self.root / "allow.txt").write_text(ALLOW)

    def rules(self):
        return private_names.load_rules(self.root / "mapping.txt", self.root / "allow.txt")


class Replace(unittest.TestCase):
    def test_rules_apply_in_order_and_skip_comments(self):
        rules, _ = private_names.load_rules_from_text(MAPPING, "")
        self.assertEqual(len(rules), 4)
        out = private_names.replace(b"ACME Law Office runs OldApp from github.com/acme/OldApp.git", rules)
        self.assertEqual(out, b"main-org runs New - App from github.com/main-dev/New-App.git")

    def test_prose_and_identifier_forms_differ(self):
        rules, _ = private_names.load_rules_from_text(MAPPING, "")
        self.assertEqual(private_names.replace(b"OldApp's README", rules), b"New - App's README")
        self.assertEqual(private_names.replace(b"the OldApp-side code", rules), b"the New-App-side code")
        self.assertEqual(private_names.replace(b"ends with OldApp.", rules), b"ends with New - App.")


class Check(unittest.TestCase):
    def test_finds_names_and_respects_the_allowlist(self):
        r = Repo({
            "docs/a.md": "fine\nmade by Acme\n",
            "keep/old.sql": "-- Acme wrote this\n",
            "src/agent.rs": 'header("User-Agent", "x (dev@acme.test)")\nlet acme = 1;\n',
            "img.png": b"\x89PNG\x00acme",
        })
        findings = private_names.check(r.root, *r.rules())
        self.assertEqual([(f.path, f.line) for f in findings], [("docs/a.md", 2), ("src/agent.rs", 2)])

    def test_finds_a_name_in_a_file_path(self):
        r = Repo({"docs/acme-notes.md": "nothing private inside\n"})
        findings = private_names.check(r.root, *r.rules())
        self.assertEqual([(f.path, f.line) for f in findings], [("docs/acme-notes.md", 0)])

    def test_a_missing_mapping_skips_instead_of_failing(self):
        r = Repo({"docs/a.md": "Acme\n"})
        env = dict(os.environ, PRIVATE_NAMES_FILE=str(r.root / "nope.txt"))
        res = subprocess.run([sys.executable, private_names.__file__, "check", str(r.root)],
                             env=env, capture_output=True, text=True)
        self.assertEqual(res.returncode, 0)
        self.assertIn("skipped", res.stdout)


class Apply(unittest.TestCase):
    def test_rewrites_files_and_paths_but_not_allowed_lines(self):
        r = Repo({
            "docs/acme-notes.md": "Acme Law Office uses OldApp\n",
            "src/agent.rs": 'header("User-Agent", "x (dev@acme.test)")\n// by acme\n',
            "keep/old.sql": "-- Acme\n",
        })
        changed = private_names.apply(r.root, *r.rules())
        self.assertIn("docs/main-dev-notes.md", changed)
        self.assertFalse((r.root / "docs/acme-notes.md").exists())
        self.assertEqual((r.root / "docs/main-dev-notes.md").read_text(), "main-org uses New - App\n")
        self.assertEqual((r.root / "src/agent.rs").read_text(),
                         'header("User-Agent", "x (dev@acme.test)")\n// by main-dev\n')
        self.assertEqual((r.root / "keep/old.sql").read_text(), "-- Acme\n")
        self.assertEqual(private_names.check(r.root, *r.rules()), [])


if __name__ == "__main__":
    unittest.main()
