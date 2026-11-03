"""Tests for check-no-real-data.py.

Every "real" value here is made up: the fixtures stand in for the real
dump.sql and Postman files, which must never be copied into a tracked file.
Run (git ignores no __pycache__ here, hence the variable):
    PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover webrtc/scripts/gitworkshop
"""

import contextlib
import importlib.util
import io
import tempfile
import time
import unittest
from pathlib import Path

_spec = importlib.util.spec_from_file_location(
    "check_no_real_data", Path(__file__).with_name("check-no-real-data.py")
)
guard = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(guard)

HEX_A = "0714212e3b4855626f7c8996a3b0bdcad7e4f1fe0b1825323f4c596673808d9a"
NPUB_A = "npub1qu2zzt3mfp2kymmu3xt28v9aett7fu07pvvz2v3lf3vkvuuq3kdqj99uqm"
NPUB_B = "npub1pcdjsd2zfawxja5rjzw64d7y680wh7q9zg0jcw2x2dsx6758jjsse4cnpn"
# Split so this file passes the guard it tests: any whole nsec literal is refused.
NSEC_C = "nsec" + "1z53z70zf2e3hqlv2j7jtr0ktmrjl9lcvrynrxszdtfnhfqvwnw5q9xrv7z"
TOKEN_HASH = "ab" * 32
# Split for the same reason as NSEC_C: a whole key header is refused anywhere.
PEM_PRIVATE = "-----BEGIN " + "PRIVATE KEY-----\nMIIBVQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----\n"
PEM_RSA = "-----BEGIN RSA " + "PRIVATE KEY-----\nMIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX\n"
PEM_OPENSSH = "-----BEGIN OPENSSH " + "PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n"
SERVICE_ACCOUNT = '{\n  "type": ' + '"service_account",\n  "project_id": "made-up"\n}\n'


def make_dump(values=None, drop=None):
    """A dump.sql with every table and column the guard requires.

    values maps (table, column) to the one row's value; every other cell is
    NULL. drop names a (table, column) to leave out of the header.
    """
    values = values or {}
    blocks = []
    for table, columns in guard.PERSONAL_COLUMNS.items():
        cols = ["id"] + [c for c in columns if (table, c) != drop]
        row = ["1"] + [values.get((table, c), r"\N") for c in cols[1:]]
        blocks.append(
            f"COPY public.{table} ({', '.join(cols)}) FROM stdin;\n"
            + "\t".join(row)
            + "\n\\.\n"
        )
    return "SET client_encoding = 'UTF8';\n\n" + "\n".join(blocks)


class GuardTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.dump = root / "real" / "dump.sql"
        self.postman = root / "real" / "postman"
        self.tree = root / "tree"
        self.allow = root / "allow.txt"
        self.postman.mkdir(parents=True)
        self.tree.mkdir()
        self.write_dump()
        (self.postman / "auth.json").write_text("{}")

    def write_dump(self, values=None, drop=None):
        self.dump.write_text(make_dump(values, drop))

    def put(self, rel, content):
        path = self.tree / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(content, bytes):
            path.write_bytes(content)
        else:
            path.write_text(content)

    def run_guard(self, allow=None):
        argv = ["--real-dump", str(self.dump), "--real-postman", str(self.postman)]
        if allow is not None:
            self.allow.write_text(allow)
            argv += ["--allow", str(self.allow)]
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = guard.main(argv + [str(self.tree)])
        return code, out.getvalue()

    def findings(self, allow=None):
        real = guard.load_real_values(self.dump, self.postman)
        allowed = set(allow or ())
        return guard.scan(self.tree, real, allowed)

    def test_clean_tree_passes(self):
        self.write_dump({("users", "npub"): NPUB_A})
        self.put("README.md", f"made-up key {NPUB_B}\n")
        code, _ = self.run_guard()
        self.assertEqual(code, 0)

    def test_real_npub_is_found_with_its_line(self):
        self.write_dump({("users", "npub"): NPUB_A})
        self.put("docs/a.md", f"one\ntwo {NPUB_A}\n")
        found = self.findings()
        self.assertEqual([(f.path, f.line) for f in found], [("docs/a.md", 2)])
        code, _ = self.run_guard()
        self.assertEqual(code, 1)

    def test_hex_form_of_a_real_npub_is_found(self):
        self.write_dump({("users", "npub"): NPUB_A})
        self.put("collection.json", f'{{"pubkey": "{HEX_A.upper()}"}}')
        self.assertEqual(len(self.findings()), 1)

    def test_real_hex_value_in_the_dump_is_found(self):
        self.write_dump({("refresh_tokens", "token_hash"): TOKEN_HASH})
        self.put("x.sql", f"insert '{TOKEN_HASH}';\n")
        self.assertEqual(len(self.findings()), 1)

    def test_email_inside_free_text_is_found(self):
        self.write_dump({("support_tickets", "body"): "write to me at jo.made@up.example ok"})
        self.put("notes.txt", "contact jo.made@up.example\n")
        self.assertEqual([f.kind for f in self.findings()], ["email"])

    def test_personal_free_text_is_found(self):
        self.write_dump({("affidavit_screening_submissions", "full_name"): "Madeup Q. Person"})
        self.put("page.html", "<p>Madeup Q. Person</p>")
        self.assertEqual(
            [f.kind for f in self.findings()],
            ["affidavit_screening_submissions.full_name"],
        )

    def test_short_free_text_is_ignored(self):
        self.write_dump({("calendar_events", "reason"): "Busy"})
        self.put("code.ts", "const reason = 'Busy';\n")
        self.assertEqual(self.findings(), [])

    def test_copy_escapes_are_undone_before_matching(self):
        self.write_dump({("screening_submissions", "reviewer_notes"): r"first line\nsecond line"})
        self.put("notes.md", "first line\nsecond line\n")
        self.assertEqual(len(self.findings()), 1)

    def test_value_copied_verbatim_in_copy_form_is_found(self):
        self.write_dump({("screening_submissions", "reviewer_notes"): r"first line\nsecond line"})
        self.put("ngit/dump.sql", "1\tfirst line\\nsecond line\t\\N\n")
        self.assertEqual(len(self.findings()), 1)

    def test_shapes_from_the_real_postman_files_are_found(self):
        (self.postman / "auth.json").write_text(f'{{"npub": "{NPUB_B}"}}')
        self.put("copy.json", f'{{"npub": "{NPUB_B}"}}')
        self.assertEqual(len(self.findings()), 1)

    def test_unlisted_nsec_is_refused(self):
        self.put("keys.txt", f"{NSEC_C}\n")
        self.assertEqual([f.kind for f in self.findings()], ["nsec"])

    def test_listed_nsec_passes(self):
        self.put("keys.txt", f"{NSEC_C}\n")
        code, _ = self.run_guard(allow=f"# made-up test keys\n{NSEC_C}\n")
        self.assertEqual(code, 0)

    def test_listed_real_value_passes(self):
        self.write_dump({("users", "npub"): NPUB_A})
        self.put("a.md", NPUB_A)
        code, _ = self.run_guard(allow=f"{NPUB_A}\n{HEX_A}\n")
        self.assertEqual(code, 0)

    def test_a_private_key_block_is_refused_in_any_file(self):
        for rel, content in [
            ("webrtc/test-deployer.txt", PEM_PRIVATE),
            ("notes/rsa.md", PEM_RSA),
            ("id_ed25519", PEM_OPENSSH),
            ("escaped.json", '{"key": "' + PEM_PRIVATE.replace("\n", "\\n") + '"}'),
        ]:
            with self.subTest(rel=rel):
                self.put(rel, content)
                self.assertEqual([(f.path, f.kind) for f in self.findings()], [(rel, "private key")])
                (self.tree / rel).unlink()

    def test_a_google_service_account_key_is_refused(self):
        self.put("webrtc/test-deployer.json", SERVICE_ACCOUNT)
        self.assertEqual([f.kind for f in self.findings()], ["service account key"])
        code, out = self.run_guard()
        self.assertEqual(code, 1)
        self.assertNotIn("made-up", out)

    def test_a_listed_value_does_not_let_a_private_key_through(self):
        self.put("key.txt", PEM_PRIVATE)
        code, _ = self.run_guard(allow=PEM_PRIVATE)
        self.assertEqual(code, 1)

    def test_a_public_key_passes(self):
        self.put("pub.pem.txt", "-----BEGIN PUBLIC KEY-----\nMFwwDQYJKoZIhvcNAQEBBQADSwAwSAJBAK\n")
        self.assertEqual(self.findings(), [])

    def test_risky_paths_are_refused(self):
        for rel in [
            "shared_auto_db_backup_1.dump",
            "db_backups/notes.txt",
            ".env",
            "webrtc/.env.test",
            "webrtc/localhost+2-key.pem",
            "webrtc/localhost.key",
            "certs/client.p12",
            "certs/client.pfx",
            "webrtc/src-rust/data/GeoLite2-Country.mmdb",
        ]:
            with self.subTest(rel=rel):
                self.put(rel, "nothing real\n")
                self.assertEqual([f.path for f in self.findings()], [rel])
                (self.tree / rel).unlink()

    def test_a_risky_file_is_reported_once_whatever_it_holds(self):
        self.write_dump({("users", "npub"): NPUB_A})
        self.put("backup.dump", f"{NPUB_A}\n{NPUB_A}\n")
        self.assertEqual([f.kind for f in self.findings()], ["risky path"])

    def test_env_examples_are_allowed(self):
        self.put("webrtc/.env.example", "JWT_SECRET=change-me\n")
        self.put("webrtc/.env.deploy.example", "JWT_SECRET=change-me\n")
        self.assertEqual(self.findings(), [])

    def test_git_directory_is_skipped(self):
        self.write_dump({("users", "npub"): NPUB_A})
        self.put(".git/objects/blob", NPUB_A)
        self.assertEqual(self.findings(), [])

    def test_binary_files_are_scanned(self):
        self.write_dump({("users", "npub"): NPUB_A})
        self.put("image.png", b"\x89PNG\x00\x01" + NPUB_A.encode() + b"\xff")
        self.assertEqual(len(self.findings()), 1)

    def test_a_value_repeated_on_one_line_is_one_finding(self):
        self.write_dump({("tickets", "name"): "zzzzzzzzzz"})
        self.put("blob.json", "z" * 500 + "\n")
        self.assertEqual([(f.path, f.line) for f in self.findings()], [("blob.json", 1)])

    def test_long_base64_runs_scan_quickly(self):
        # The email pattern once backtracked across whole base64 images:
        # 5 s for 50 KB, minutes for the repository.
        self.put("image.json", "A" * 200_000)
        started = time.monotonic()
        self.findings()
        self.assertLess(time.monotonic() - started, 2)

    def test_many_hits_deep_in_a_big_file_scan_quickly(self):
        # Counting lines from the top for every hit took 95 s on the real dump.
        self.write_dump({("users", "npub"): NPUB_A})
        self.put("big.sql", "x\n" * 2_500_000 + f"{NPUB_A}\n" * 1000)
        started = time.monotonic()
        found = self.findings()
        self.assertLess(time.monotonic() - started, 2)
        self.assertEqual(found[0].line, 2_500_001)

    def test_missing_dump_exits_2(self):
        self.dump.unlink()
        code, _ = self.run_guard()
        self.assertEqual(code, 2)

    def test_missing_postman_dir_exits_2(self):
        (self.postman / "auth.json").unlink()
        self.postman.rmdir()
        code, _ = self.run_guard()
        self.assertEqual(code, 2)

    def test_missing_personal_column_exits_2(self):
        self.write_dump(drop=("users", "lightning_contact"))
        code, out = self.run_guard()
        self.assertEqual(code, 2)
        self.assertIn("users.lightning_contact", out)

    def run_guard_without_real_sources(self, *extra):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = guard.main([*extra, str(self.tree)])
        return code, out.getvalue()

    def test_without_real_sources_a_clean_tree_passes(self):
        self.write_dump({("users", "npub"): NPUB_A})
        self.put("README.md", f"ask {NPUB_A}\n")
        code, out = self.run_guard_without_real_sources()
        self.assertEqual(code, 0, out)

    def test_without_real_sources_an_nsec_is_still_refused(self):
        self.put("keys.txt", f"{NSEC_C}\n")
        code, out = self.run_guard_without_real_sources()
        self.assertEqual(code, 1)
        self.assertIn("keys.txt:1: nsec", out)

    def test_without_real_sources_a_risky_file_is_still_refused(self):
        self.put(".env", "SECRET=x\n")
        code, _ = self.run_guard_without_real_sources()
        self.assertEqual(code, 1)

    def test_one_real_source_without_the_other_exits_2(self):
        code, _ = self.run_guard_without_real_sources("--real-dump", str(self.dump))
        self.assertEqual(code, 2)

    def test_output_never_shows_a_full_value(self):
        name = "Madeup Q. Person"
        self.write_dump(
            {("users", "npub"): NPUB_A, ("affidavit_screening_submissions", "full_name"): name}
        )
        self.put("a.md", f"{NPUB_A}\n{name}\n")
        code, out = self.run_guard()
        self.assertEqual(code, 1)
        self.assertIn("a.md:1", out)
        self.assertIn("a.md:2", out)
        self.assertNotIn(NPUB_A, out)
        self.assertNotIn(name, out)


if __name__ == "__main__":
    unittest.main()
