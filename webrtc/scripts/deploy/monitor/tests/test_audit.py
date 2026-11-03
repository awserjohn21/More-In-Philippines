import base64
import json
import subprocess
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

from deploymon.audit import parse_impersonations, signed_assertion, who_deployed


def at(s):
    return datetime.fromisoformat(s)


def entry(ts, who):
    return {
        "timestamp": ts,
        "resource": {"type": "service_account", "labels": {"email_id": "cd-deployer@p.iam.gserviceaccount.com"}},
        "protoPayload": {"methodName": "GenerateAccessToken", "authenticationInfo": {"principalEmail": who}},
    }


class Impersonations(unittest.TestCase):
    def test_reads_who_and_when(self):
        got = parse_impersonations({"entries": [entry("2026-10-30T01:50:00.123456Z", "dev3@main-org.example")]})
        self.assertEqual(got, [(at("2026-10-30T01:50:00.123456+00:00"), "dev3@main-org.example")])

    def test_skips_entries_without_a_person(self):
        broken = entry("2026-10-30T01:50:00Z", "x")
        del broken["protoPayload"]["authenticationInfo"]
        self.assertEqual(parse_impersonations({"entries": [broken, {}]}), [])
        self.assertEqual(parse_impersonations({}), [])


class Attribution(unittest.TestCase):
    changed = at("2026-10-30T10:00:00+08:00")
    seen_before = at("2026-10-30T09:59:30+08:00")

    def test_the_person_who_borrowed_the_account_just_before(self):
        imps = [(self.changed - timedelta(minutes=4), "dev3@main-org.example"),
                (self.changed - timedelta(days=1), "old@main-org.example")]
        self.assertEqual(who_deployed(imps, self.changed, self.seen_before, timedelta(minutes=30)),
                         ["dev3@main-org.example"])

    def test_two_people_in_the_window_are_both_named_newest_first(self):
        imps = [(self.changed - timedelta(minutes=20), "a@x"),
                (self.changed - timedelta(minutes=3), "b@x"),
                (self.changed - timedelta(minutes=10), "a@x")]
        self.assertEqual(who_deployed(imps, self.changed, self.seen_before, timedelta(minutes=30)), ["b@x", "a@x"])

    def test_nobody_in_the_window(self):
        imps = [(self.changed + timedelta(minutes=5), "late@x")]
        self.assertEqual(who_deployed(imps, self.changed, self.seen_before, timedelta(minutes=30)), [])


class Assertion(unittest.TestCase):
    def test_is_a_jwt_signed_with_the_key(self):
        with tempfile.TemporaryDirectory() as d:
            key = Path(d) / "k.pem"
            pub = Path(d) / "p.pem"
            subprocess.run(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048", "-out", key],
                           check=True, capture_output=True)
            subprocess.run(["openssl", "pkey", "-in", key, "-pubout", "-out", pub], check=True, capture_output=True)
            sa = {"client_email": "deploy-monitor@p.iam.gserviceaccount.com", "private_key": key.read_text(),
                  "token_uri": "https://oauth2.googleapis.com/token"}
            jwt = signed_assertion(sa, "https://www.googleapis.com/auth/logging.read", now=1_800_000_000)

            head, claims, sig = jwt.split(".")
            pad = lambda s: s + "=" * (-len(s) % 4)
            body = json.loads(base64.urlsafe_b64decode(pad(claims)))
            self.assertEqual(body["iss"], sa["client_email"])
            self.assertEqual(body["aud"], sa["token_uri"])
            self.assertEqual(body["exp"] - body["iat"], 3600)
            (Path(d) / "sig").write_bytes(base64.urlsafe_b64decode(pad(sig)))
            (Path(d) / "msg").write_bytes(f"{head}.{claims}".encode())
            ok = subprocess.run(["openssl", "dgst", "-sha256", "-verify", pub, "-signature", Path(d) / "sig", Path(d) / "msg"],
                                capture_output=True)
            self.assertEqual(ok.returncode, 0, ok.stderr)


if __name__ == "__main__":
    unittest.main()
