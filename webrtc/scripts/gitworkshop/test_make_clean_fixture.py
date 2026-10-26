"""Tests for make-clean-fixture.py.

Every "real" value here is made up, as in test_check_no_real_data.py.
Run (git ignores no __pycache__ here, hence the variable):
    PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover webrtc/scripts/gitworkshop
"""

import contextlib
import importlib.util
import io
import json
import re
import tempfile
import unittest
from pathlib import Path


def _load(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(filename))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


fixture = _load("make_clean_fixture", "make-clean-fixture.py")
guard = _load("check_no_real_data", "check-no-real-data.py")

NPUB_A = "npub1qu2zzt3mfp2kymmu3xt28v9aett7fu07pvvz2v3lf3vkvuuq3kdqj99uqm"
NPUB_B = "npub1pcdjsd2zfawxja5rjzw64d7y680wh7q9zg0jcw2x2dsx6758jjsse4cnpn"
NPUB_A_HEX = guard._npub_to_hex(NPUB_A).decode()
# Split so this file passes the guard: any whole nsec literal is refused.
NSEC_C = "nsec" + "1z53z70zf2e3hqlv2j7jtr0ktmrjl9lcvrynrxszdtfnhfqvwnw5q9xrv7z"
DOC_KEY = "law-firm-files/affidavit-0001.pdf"
TYPES = {"bytea": "bytea", "json": "jsonb"}
NPUB_RE = re.compile(r"npub1[02-9ac-hj-np-z]{58}")


def sample(kind, label):
    """A made-up stand-in for a real value of this kind, unique per label."""
    return {
        "npub": NPUB_B,
        "name": f"Real Person {label}",
        "text": f"Real text of {label}",
        "url": f"https://real.example.org/{label}",
        "key": f"law-firm-files/{label}.pdf",
        "image": f"data:image/jpeg;base64,REALIMAGE{label}",
        "hex": "cd" * 32,
        "bytea": r"\\xdeadbeefcafebabe",
        "json": '{"ip": "203.0.113.77 of ' + label + '", "count": 3}',
        "uuid": "123e4567-e89b-42d3-a456-426614174000",
    }[kind]


def copy_block(table, columns, rows):
    header = f"COPY public.{table} ({', '.join(c for c, _ in columns)}) FROM stdin;\n"
    return header + "".join("\t".join(r) + "\n" for r in rows) + "\\.\n"


def create_table(table, columns):
    body = ",\n".join(f"    {c} {t}" for c, t in columns)
    return f"CREATE TABLE public.{table} (\n{body}\n);\n"


def make_dump(tables, tail=""):
    """tables maps name -> (columns as (name, type), rows as lists of fields)."""
    parts = ["SET client_encoding = 'UTF8';\n"]
    parts += [create_table(t, cols) for t, (cols, _) in tables.items()]
    parts += [copy_block(t, cols, rows) for t, (cols, rows) in tables.items()]
    return "\n".join(parts) + "\n" + tail


def base_tables():
    return {
        "users": (
            [("id", "integer NOT NULL"), ("npub", "text"), ("approval_status", "character varying(20)"),
             ("rejection_feedback", "text"), ("created_at", "timestamp with time zone"),
             ("live_check_photo", "text"), ("btcpay_api_key_enc", "bytea")],
            [["7", NPUB_A, "approved", "Your ID photo is blurry", "2026-03-01 10:00:00+00",
              "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ", r"\\x0011223344556677"],
             ["8", NPUB_B, "pending", r"\N", "2026-03-02 10:00:00+00", r"\N", r"\N"]],
        ),
        "rooms": (
            [("room_id", "integer NOT NULL"), ("room_name", "character varying(255) NOT NULL")],
            [["7", NPUB_A]],
        ),
        "approval": (
            [("id", "integer NOT NULL"), ("document1", "text"), ("status", "character varying(20)")],
            [["1", DOC_KEY, "approved"]],
        ),
        "affidavit_screening_submissions": (
            [("id", "integer NOT NULL"), ("affidavit_key", "text"), ("full_name", "text"),
             ("country", "text")],
            [["1", DOC_KEY, "Juana Realname", "Philippines"]],
        ),
        "calendar_events": (
            [("id", "integer NOT NULL"), ("reason", "text"), ("status", "character varying(20)")],
            [["1", r"Personal\tnote one", "active"], ["2", "aaaaaaaaaaaa", "active"]],
        ),
        "audit_logs": (
            [("id", "bigint NOT NULL"), ("category", "character varying(32)"),
             ("message", "text"), ("details", "jsonb")],
            [["1", r"auth\tx", "Login by real lawyer", '{"ip": "203.0.113.77", "attempts": 3}']],
        ),
    }


class FakerTest(unittest.TestCase):
    """A real value cached for one column must still fit the next one."""

    def test_a_value_first_made_up_unlimited_fits_a_narrower_column(self):
        faker = fixture.Faker([])
        faker.value("text", "reason", "Real reason given at length")
        self.assertLessEqual(len(faker.value("text", "code", "Real reason given at length", 10)), 10)

    def test_a_value_first_shortened_is_whole_in_a_wider_column(self):
        faker = fixture.Faker([])
        short = faker.value("text", "code", "Real reason given at length", 10)
        self.assertGreater(len(faker.value("text", "reason", "Real reason given at length")), len(short))

    def test_a_value_seen_as_text_still_becomes_a_uuid_in_a_uuid_column(self):
        faker = fixture.Faker([])
        real = sample("uuid", "x")
        faker.value("text", "notes", real)
        made_up = faker.value("uuid", "token_hash", real)
        self.assertRegex(made_up, r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$")
        self.assertNotEqual(made_up, real)


class FixtureTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.real = self.root / "real"
        self.dump = self.real / "db" / "dump.sql"
        self.postman = self.real / "postman"
        self.out = self.root / "out"
        (self.postman / "collections").mkdir(parents=True)
        self.dump.parent.mkdir(parents=True)
        self.tables = base_tables()
        self.tail = (
            f"INSERT INTO public.blobs (uploader) SELECT id FROM public.users WHERE npub = '{NPUB_A}';\n"
            f"-- hex form {NPUB_A_HEX}\n"
            "INSERT INTO public.notes (body) VALUES ('Personal\tnote one'), ('xaaaaaaaaaaaay');\n"
        )
        self.collection = {
            "item": [{"event": [{"script": {"exec": [
                f"const payload = {{ sub: '{NPUB_A}', user_id: 7 }};",
                "pm.expect(body.npub).to.eql('" + NPUB_B + "');",
                "const contact = 'someone.real@realmail.example';",
                "const blob = '" + "ab" * 32 + "';",
            ]}}]}]
        }
        self.write_inputs()

    def write_inputs(self):
        self.dump.write_text(make_dump(self.tables, self.tail))
        (self.postman / "collections" / "auth.json").write_text(json.dumps(self.collection, indent=2))
        (self.postman / "environment.json").write_text("{}")

    def run_fixture(self, out=None, allow=None):
        argv = ["--real-dump", str(self.dump), "--real-postman", str(self.postman),
                "--out", str(out or self.out)]
        if allow is not None:
            allow_file = self.root / "allow.txt"
            allow_file.write_text("# vetted\n" + "\n".join(allow) + "\n")
            argv += ["--allow", str(allow_file)]
        stdout, stderr = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = fixture.main(argv)
        return code, stdout.getvalue() + stderr.getvalue()

    def made_up(self):
        dump = (self.out / "db" / "dump.sql").read_text()
        auth = (self.out / "postman" / "collections" / "auth.json").read_text()
        return dump, auth

    def copy_rows(self, dump, table):
        m = re.search(rf"^COPY public\.{table} \(.*?\) FROM stdin;\n(.*?)^\\\.$", dump, re.S | re.M)
        return [line.split("\t") for line in m.group(1).splitlines()]

    def test_personal_values_are_replaced(self):
        self.assertEqual(self.run_fixture()[0], 0)
        dump, auth = self.made_up()
        for real in (NPUB_A, NPUB_B, NPUB_A_HEX, "Your ID photo is blurry", "/9j/4AAQSkZJRgABAQ",
                     "0011223344556677", DOC_KEY, "Juana Realname", r"Personal\tnote one",
                     "Login by real lawyer", "203.0.113.77", "someone.real@realmail.example"):
            self.assertNotIn(real, dump + auth)

    def test_kept_columns_ids_nulls_and_escapes_are_unchanged(self):
        self.run_fixture()
        dump, _ = self.made_up()
        users = self.copy_rows(dump, "users")
        self.assertEqual([r[0] for r in users], ["7", "8"])
        self.assertEqual([r[2] for r in users], ["approved", "pending"])
        self.assertEqual(users[0][4], "2026-03-01 10:00:00+00")
        self.assertEqual(users[1][3], r"\N")
        self.assertEqual(self.copy_rows(dump, "audit_logs")[0][1], r"auth\tx")
        self.assertEqual(self.copy_rows(dump, "affidavit_screening_submissions")[0][3], "Philippines")

    def test_same_real_value_gets_the_same_fake_everywhere(self):
        self.run_fixture()
        dump, auth = self.made_up()
        fake_a = self.copy_rows(dump, "users")[0][1]
        self.assertEqual(self.copy_rows(dump, "rooms")[0][1], fake_a)
        self.assertIn(f"WHERE npub = '{fake_a}'", dump)
        self.assertIn(f"sub: '{fake_a}'", auth)
        self.assertIn(guard._npub_to_hex(fake_a).decode(), dump)
        self.assertEqual(self.copy_rows(dump, "approval")[0][1],
                         self.copy_rows(dump, "affidavit_screening_submissions")[0][1])

    def test_fake_npubs_are_valid_keys(self):
        self.run_fixture()
        dump, auth = self.made_up()
        fakes = set(NPUB_RE.findall(dump + auth))
        self.assertEqual(len(fakes), 2)
        p = 2**256 - 2**32 - 977
        for npub in fakes:
            self.assertTrue(bech32_checksum_ok(npub), npub)
            x = int(guard._npub_to_hex(npub), 16)
            self.assertEqual(pow((x**3 + 7) % p, (p - 1) // 2, p), 1, npub)

    def test_placeholder_npubs_keep_the_npub_prefix(self):
        cols, rows = self.tables["users"]
        rows.append(["9", "npub1superadmintest0000", "approved", r"\N", r"\N", r"\N", r"\N"])
        self.write_inputs()
        self.run_fixture()
        dump, _ = self.made_up()
        fake = self.copy_rows(dump, "users")[2][1]
        self.assertNotIn("superadmintest", fake)
        self.assertTrue(fake.startswith("npub1"), fake)
        self.assertIsNone(NPUB_RE.fullmatch(fake))

    def test_allowed_values_are_left_unchanged(self):
        self.assertEqual(self.run_fixture(allow=[NPUB_A, "Juana Realname"])[0], 0)
        dump, auth = self.made_up()
        self.assertEqual(self.copy_rows(dump, "users")[0][1], NPUB_A)
        self.assertEqual(self.copy_rows(dump, "rooms")[0][1], NPUB_A)
        self.assertIn(f"sub: '{NPUB_A}'", auth)
        self.assertIn(NPUB_A_HEX, dump)
        self.assertEqual(self.copy_rows(dump, "affidavit_screening_submissions")[0][2], "Juana Realname")
        self.assertNotIn(NPUB_B, dump + auth)

    def test_long_real_values_are_replaced_in_sql_and_postman_only_as_whole_words(self):
        self.run_fixture()
        dump, _ = self.made_up()
        tail = dump[dump.index("INSERT INTO public.notes"):]
        self.assertNotIn("Personal\tnote one", tail)
        self.assertIn("'xaaaaaaaaaaaay'", tail)

    def test_bytea_and_json_keep_their_shape(self):
        self.run_fixture()
        dump, _ = self.made_up()
        fake_bytes = self.copy_rows(dump, "users")[0][6]
        self.assertTrue(fake_bytes.startswith(r"\\x"))
        self.assertEqual(len(fake_bytes), len(r"\\x0011223344556677"))
        details = json.loads(self.copy_rows(dump, "audit_logs")[0][3])
        self.assertEqual(set(details), {"ip", "attempts"})
        self.assertEqual(details["attempts"], 3)

    # A string inside JSON is often a role or event name that the schema also
    # spells out; replaced everywhere, it rewrote a migration's name in a
    # comment, and could rewrite a CHECK list. The guard reads a JSON column
    # as one whole value, which is still replaced.
    def test_strings_inside_json_are_replaced_only_in_their_own_field(self):
        cols, rows = self.tables["audit_logs"]
        rows.append(["2", "account_admin", "Role changed", '{"from_role": "tech_admin_x"}'])
        self.tail += ("-- Mirror of 045_remove_tech_admin_x_role.sql\n"
                      "ALTER TABLE public.users ADD CHECK (role <> 'tech_admin_x');\n")
        self.write_inputs()
        self.assertEqual(self.run_fixture()[0], 0)
        dump, _ = self.made_up()
        self.assertIn("-- Mirror of 045_remove_tech_admin_x_role.sql\n", dump)
        self.assertIn("CHECK (role <> 'tech_admin_x')", dump)
        details = json.loads(self.copy_rows(dump, "audit_logs")[1][3])
        self.assertNotEqual(details["from_role"], "tech_admin_x")

    def test_images_become_a_small_placeholder(self):
        self.run_fixture()
        dump, _ = self.made_up()
        photo = self.copy_rows(dump, "users")[0][5]
        self.assertTrue(photo.startswith("data:image/"))
        self.assertLess(len(photo), 200)

    def test_postman_output_is_valid_json_and_stale_copies_are_removed(self):
        stale = self.out / "postman" / "collections" / "deleted.json"
        stale.parent.mkdir(parents=True)
        stale.write_text("{}")
        self.assertEqual(self.run_fixture()[0], 0)
        json.loads((self.out / "postman" / "collections" / "auth.json").read_text())
        self.assertFalse(stale.exists())

    def test_output_is_the_same_on_every_run(self):
        self.run_fixture()
        first = self.made_up()
        self.run_fixture()
        self.assertEqual(self.made_up(), first)

    def test_unclassified_text_column_refuses(self):
        cols, rows = self.tables["users"]
        self.tables["users"] = (cols + [("nickname", "text")], [r + ["Juanita"] for r in rows])
        self.write_inputs()
        code, out = self.run_fixture()
        self.assertEqual(code, 2)
        self.assertIn("users.nickname", out)
        self.assertFalse(self.out.exists())

    def test_unknown_table_with_rows_refuses(self):
        self.tables["diary"] = ([("id", "integer"), ("entry", "text")], [["1", "Dear diary"]])
        self.write_inputs()
        code, out = self.run_fixture()
        self.assertEqual(code, 2)
        self.assertIn("diary.entry", out)

    def test_unknown_table_without_rows_is_fine(self):
        self.tables["diary"] = ([("id", "integer"), ("entry", "text")], [])
        self.write_inputs()
        self.assertEqual(self.run_fixture()[0], 0)

    def test_nsec_in_input_refuses(self):
        self.collection["item"].append({"name": NSEC_C})
        self.write_inputs()
        code, _ = self.run_fixture()
        self.assertEqual(code, 2)
        self.assertFalse(self.out.exists())

    def test_refuses_to_write_over_or_inside_the_real_files(self):
        before = self.dump.read_bytes(), (self.postman / "collections" / "auth.json").read_bytes()
        for out in (self.real, self.postman, self.dump.parent, self.postman / "collections" / "x"):
            code, msg = self.run_fixture(out)
            self.assertEqual(code, 2, out)
            self.assertIn("refusing", msg)
        after = self.dump.read_bytes(), (self.postman / "collections" / "auth.json").read_bytes()
        self.assertEqual(after, before)
        self.assertFalse((self.postman / "collections" / "x").exists())

    def test_every_guarded_column_is_faked(self):
        # rooms.room_id is an integer, which the script keeps and the guard ignores.
        for table, columns in guard.PERSONAL_COLUMNS.items():
            for column in columns:
                if (table, column) == ("rooms", "room_id"):
                    continue
                kind = fixture.COLUMNS.get(table, {}).get(column)
                self.assertNotIn(kind, (None, "keep"), f"{table}.{column}")

    def test_every_faked_column_is_guarded(self):
        # The two lists are kept by hand: a column the fixture treats as
        # personal but the guard does not load lets its real values through.
        for table, columns in fixture.COLUMNS.items():
            for column, kind in columns.items():
                if kind == "keep":
                    continue
                self.assertIn(column, guard.PERSONAL_COLUMNS.get(table, ()), f"{table}.{column}")

    def test_output_passes_the_guard(self):
        tables = {}
        for table, columns in guard.PERSONAL_COLUMNS.items():
            cols = [("id", "integer NOT NULL")]
            row = ["1"]
            for column in columns:
                if (table, column) == ("rooms", "room_id"):
                    cols.append((column, "integer"))
                    row.append("1")
                    continue
                kind = fixture.COLUMNS[table][column]
                cols.append((column, TYPES.get(kind, "text")))
                row.append(sample(kind, f"{table}-{column}"))
            tables[table] = (cols, [row])
        self.dump.write_text(make_dump(tables, self.tail))
        self.assertEqual(self.run_fixture()[0], 0)
        found = guard.scan(self.out, guard.load_real_values(self.dump, self.postman),
                           allowed={"ab" * 32})
        self.assertEqual(found, [])


def bech32_checksum_ok(text):
    hrp, data = text.split("1", 1)
    values = [fixture.BECH32.index(c) for c in data]
    expanded = [ord(c) >> 5 for c in hrp] + [0] + [ord(c) & 31 for c in hrp]
    return fixture._bech32_polymod(expanded + values) == 1


if __name__ == "__main__":
    unittest.main()
