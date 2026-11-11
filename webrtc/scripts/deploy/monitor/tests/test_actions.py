import base64
import hashlib
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from deploymon.actions import Actions, Refused, check_auth, nak_verify

NOW = 1_800_000_000
URL = "http://serverlan.local:8787/api/actions/cancel"
ME = "a" * 64
STRANGER = "b" * 64
RUN = "1" * 64
OTHER_RUN = "2" * 64
FAILED_RUN = "3" * 64
TEMPLATE = {"kind": 9840, "content": "", "tags": [["p", "f" * 64], ["c", "c" * 40], ["w", "ci.yml", "d" * 64]]}
SHA = "c" * 40


def auth(body=b"", url=URL, method="POST", pubkey=ME, created_at=NOW, kind=27235, sig="good", eid="e1", extra=()):
    tags = [["u", url], ["method", method], ["payload", hashlib.sha256(body).hexdigest()], *extra]
    event = {"id": eid, "pubkey": pubkey, "created_at": created_at, "kind": kind, "tags": tags, "content": "", "sig": sig}
    return "Nostr " + base64.b64encode(json.dumps(event).encode()).decode()


def good_sig(event):
    return event.get("sig") == "good"


class CheckAuth(unittest.TestCase):
    def check(self, header, body=b"", url=URL, method="POST"):
        return check_auth(header, method, url, body, NOW, good_sig)

    def refused(self, header, **kw):
        with self.assertRaises(Refused) as cm:
            self.check(header, **kw)
        return cm.exception

    def test_a_valid_signature_names_its_signer(self):
        self.assertEqual(self.check(auth(b'{"run":"x"}'), body=b'{"run":"x"}')["pubkey"], ME)

    def test_no_header_is_refused_as_not_signed_in(self):
        e = self.refused(None)
        self.assertEqual((e.status, e.code), (401, "auth_missing"))

    def test_garbage_is_refused(self):
        self.assertEqual(self.refused("Nostr !!!").code, "auth_malformed")
        self.assertEqual(self.refused("Bearer abc").code, "auth_missing")

    def test_another_kind_is_refused(self):
        self.assertEqual(self.refused(auth(kind=1)).code, "auth_malformed")

    def test_a_signature_for_another_url_or_method_is_refused(self):
        self.assertEqual(self.refused(auth(url="http://serverlan.local:8787/api/actions/deploy-test")).code, "auth_wrong_request")
        self.assertEqual(self.refused(auth(method="GET")).code, "auth_wrong_request")

    def test_a_signature_over_another_body_is_refused(self):
        self.assertEqual(self.refused(auth(b'{"run":"x"}'), body=b'{"run":"y"}').code, "auth_wrong_request")

    def test_an_old_or_future_signature_is_refused(self):
        self.assertEqual(self.refused(auth(created_at=NOW - 61)).code, "auth_expired")
        self.assertEqual(self.refused(auth(created_at=NOW + 61)).code, "auth_expired")

    def test_a_bad_signature_is_refused(self):
        self.assertEqual(self.refused(auth(sig="bad")).code, "auth_bad_signature")


@unittest.skipUnless(shutil.which("nak"), "nak is not installed")
class NakVerify(unittest.TestCase):
    def test_a_real_signature_passes_and_a_changed_event_fails(self):
        out = subprocess.run(["nak", "event", "-k", "27235", "-t", f"u={URL}", "--sec", "01" * 32, "-c", ""],
                             input="", capture_output=True, text=True, check=True, timeout=10).stdout
        event = json.loads(out)
        self.assertTrue(nak_verify(event))
        self.assertFalse(nak_verify({**event, "content": "changed"}))


class FakeWorld:
    def __init__(self):
        self.maint = {"MoreInLaw-Online": {ME}, "MoreInLaw-Offline": {STRANGER}}
        self.runs = {RUN: {"repo": "MoreInLaw-Online", "state": "running"},
                     OTHER_RUN: {"repo": "MoreInLaw-Offline", "state": "running"},
                     FAILED_RUN: {"repo": "MoreInLaw-Online", "state": "failure"}}
        self.commits = {SHA}

    def maintainers(self, repo):
        return self.maint.get(repo)

    def run(self, run_id):
        return self.runs.get(run_id)

    def running_runs(self):
        return [{"id": i, **r} for i, r in self.runs.items() if r["state"] == "running"]

    def retry_template(self, run_id):
        return TEMPLATE if run_id == FAILED_RUN else None

    def has_commit(self, sha):
        return sha in self.commits

    def name(self, pubkey):
        return "dev3\n==> deployed" if pubkey == ME else None


class ActionsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.spool = Path(self.tmp.name)
        (self.spool / "ci").mkdir()
        (self.spool / "deploy").mkdir()
        self.world = FakeWorld()
        self.published = []
        self.actions = Actions(self.spool, self.world, "MoreInLaw-Online", verify=good_sig, now=lambda: NOW,
                               publish=self.publish)

    def publish(self, event):
        self.published.append(event)
        return 2

    def tearDown(self):
        self.tmp.cleanup()

    def call(self, name, payload, **kw):
        body = json.dumps(payload).encode()
        url = f"http://serverlan.local:8787/api/actions/{name}"
        return self.actions.handle(name, auth(body, url=url, **kw), url, body)

    def refused(self, *args, **kw):
        with self.assertRaises(Refused) as cm:
            self.call(*args, **kw)
        return cm.exception

    def requests(self, kind):
        return [json.loads(p.read_text()) for p in sorted((self.spool / kind).glob("*.json"))]

    def test_a_maintainer_cancels_a_running_run(self):
        self.assertEqual(self.call("cancel", {"run": RUN}), {"runs": [RUN], "skipped": 0})
        [req] = self.requests("ci")
        self.assertEqual((req["action"], req["runs"], req["by"]), ("cancel", [RUN], ME))

    def test_the_request_file_is_named_after_the_signed_event_and_left_whole(self):
        self.call("cancel", {"run": RUN}, eid="f" * 64)
        self.assertEqual([p.name for p in (self.spool / "ci").iterdir()], ["f" * 64 + ".json"])

    def test_the_name_cannot_break_into_a_second_journal_line(self):
        self.call("cancel", {"run": RUN})
        self.assertNotIn("\n", self.requests("ci")[0]["name"])

    def test_the_page_learns_who_asked_to_cancel_each_run(self):
        self.assertEqual(self.actions.cancelled(), {})
        self.call("cancel-all", {})
        self.assertEqual(self.actions.cancelled(), {RUN: "dev3 deployed"})

    def test_someone_who_does_not_maintain_the_runs_repository_is_refused(self):
        e = self.refused("cancel", {"run": OTHER_RUN})
        self.assertEqual((e.status, e.code), (403, "not_maintainer"))
        self.assertEqual(self.requests("ci"), [])

    def test_a_finished_or_unknown_run_is_refused(self):
        self.world.runs[RUN]["state"] = "failure"
        self.assertEqual(self.refused("cancel", {"run": RUN}).code, "not_running")
        self.assertEqual(self.refused("cancel", {"run": "9" * 64}, eid="e2").status, 409)

    def test_a_queued_run_can_be_cancelled_and_waits_until_it_starts(self):
        self.world.runs[RUN]["state"] = "queued"
        self.assertEqual(self.call("cancel", {"run": RUN}), {"runs": [RUN], "skipped": 0})
        self.assertEqual(self.actions.waiting({}.get), [RUN])
        # Still queued: the run is unfinished, so the cancel is kept, not forgotten.
        self.assertEqual(self.resend({}), [])
        self.actions.now = lambda: NOW + 600
        self.assertEqual(self.resend({RUN: NOW + 590}), [RUN])
        self.assertEqual(self.actions.cancelled(), {RUN: "dev3 deployed"})

    def test_a_malformed_run_id_is_refused(self):
        e = self.refused("cancel", {"run": "1; rm -rf /"})
        self.assertEqual((e.status, e.code), (400, "bad_request"))

    def test_the_same_signature_works_once(self):
        self.call("cancel", {"run": RUN})
        self.assertEqual(self.refused("cancel", {"run": RUN}).code, "auth_replayed")

    def test_unknown_maintainers_are_a_503_not_a_403(self):
        self.world.maint = {}
        self.assertEqual(self.refused("cancel", {"run": RUN}).status, 503)

    def test_cancel_all_takes_only_the_runs_the_signer_maintains(self):
        self.assertEqual(self.call("cancel-all", {}), {"runs": [RUN], "skipped": 1})
        self.assertEqual(self.requests("ci")[0]["runs"], [RUN])

    def test_cancel_all_with_nothing_running_is_refused(self):
        self.world.runs = {}
        self.assertEqual(self.refused("cancel-all", {}).code, "nothing_running")

    def test_cancel_all_with_only_others_runs_is_refused(self):
        del self.world.runs[RUN]
        self.assertEqual(self.refused("cancel-all", {}).code, "not_maintainer")

    def test_an_online_maintainer_deploys_a_known_commit_to_test(self):
        self.assertEqual(self.call("deploy-test", {"sha": SHA}), {"sha": SHA, "skip_ci": False})
        [req] = self.requests("deploy")
        self.assertEqual((req["action"], req["sha"]), ("deploy-test", SHA))

    def test_deploy_carries_the_skip_ci_choice(self):
        self.call("deploy-test", {"sha": SHA, "skip_ci": True})
        self.assertIs(self.requests("deploy")[0]["skip_ci"], True)

    def test_deploy_keeps_the_ci_check_by_default(self):
        self.call("deploy-test", {"sha": SHA})
        self.assertIs(self.requests("deploy")[0]["skip_ci"], False)

    def test_skip_ci_must_be_true_or_false(self):
        self.assertEqual(self.refused("deploy-test", {"sha": SHA, "skip_ci": "yes"}).code, "bad_request")

    def test_deploy_refuses_a_non_maintainer_a_bad_or_unknown_commit(self):
        self.world.maint["MoreInLaw-Online"] = {STRANGER}
        self.assertEqual(self.refused("deploy-test", {"sha": SHA}).code, "not_maintainer")
        self.world.maint["MoreInLaw-Online"] = {ME}
        self.assertEqual(self.refused("deploy-test", {"sha": "c" * 39}, eid="e2").code, "bad_request")
        self.assertEqual(self.refused("deploy-test", {"sha": "d" * 40}, eid="e3").code, "unknown_commit")

    def test_an_unknown_action_is_a_404(self):
        self.assertEqual(self.refused("reboot", {}).status, 404)

    def test_without_the_request_folder_actions_are_off(self):
        actions = Actions(self.spool / "missing", self.world, "MoreInLaw-Online", verify=good_sig, now=lambda: NOW)
        self.assertFalse(actions.enabled())
        body = json.dumps({"run": RUN}).encode()
        with self.assertRaises(Refused) as cm:
            actions.handle("cancel", auth(body, url=URL), URL, body)
        self.assertEqual((cm.exception.status, cm.exception.code), (503, "actions_off"))

    # A run is "running" for minutes before ngit-ci starts its act (8 on 2026-11-06),
    # and ci-cancel.sh can stop only act.
    def resend(self, started, running=(RUN, OTHER_RUN)):
        return self.actions.resend_cancels(set(running), started.get)

    def test_a_cancel_sent_before_act_starts_is_sent_again_once_act_starts(self):
        self.call("cancel", {"run": RUN})
        self.assertEqual(self.resend({}), [])
        self.assertEqual(self.actions.waiting({}.get), [RUN])
        self.actions.now = lambda: NOW + 200
        self.assertEqual(self.resend({RUN: NOW + 190}), [RUN])
        first, again = sorted(self.requests("ci"), key=lambda r: r["at"])
        self.assertEqual((again["action"], again["runs"], again["by"], again["name"]),
                         ("cancel", [RUN], ME, first["name"]))
        self.assertEqual(self.actions.waiting({RUN: NOW + 190}.get), [])

    def test_it_is_sent_again_only_once_per_act_start(self):
        self.call("cancel", {"run": RUN})
        self.assertEqual(self.resend({RUN: NOW + 5}), [RUN])
        self.assertEqual(self.resend({RUN: NOW + 5}), [])
        self.assertEqual(self.resend({RUN: NOW + 60}), [RUN])
        self.assertEqual(len(self.requests("ci")), 3)

    def test_an_act_that_was_already_running_gets_no_second_request(self):
        self.call("cancel", {"run": RUN})
        self.assertEqual(self.resend({RUN: NOW - 300}), [])
        self.assertEqual(len(self.requests("ci")), 1)

    def test_a_run_that_ended_is_forgotten(self):
        self.call("cancel", {"run": RUN})
        self.resend({}, running=())
        self.assertEqual(self.resend({RUN: NOW + 5}), [])
        self.assertEqual(self.actions.waiting({}.get), [])
        self.assertEqual(self.actions.cancelled(), {RUN: "dev3 deployed"})


def trigger(pubkey=ME, created_at=NOW, kind=9840, tags=None, sig="good", eid="f1"):
    return {"id": eid, "pubkey": pubkey, "created_at": created_at, "kind": kind,
            "tags": TEMPLATE["tags"] if tags is None else tags, "content": "", "sig": sig}


class Retry(ActionsTest):
    def retry(self, run=FAILED_RUN, **kw):
        return self.actions.retry(json.dumps({"run": run, "event": trigger(**kw)}).encode())

    def refused_retry(self, **kw):
        with self.assertRaises(Refused) as cm:
            self.retry(**kw)
        return cm.exception

    def test_a_maintainers_signed_trigger_is_published_as_signed(self):
        self.assertEqual(self.retry(), {"run": FAILED_RUN, "trigger": "f1", "relays": 2})
        self.assertEqual(self.published, [trigger()])

    def test_the_template_is_the_runs_trigger_unsigned(self):
        self.assertEqual(self.actions.retry_template(FAILED_RUN), TEMPLATE)
        with self.assertRaises(Refused) as cm:
            self.actions.retry_template(RUN)
        self.assertEqual((cm.exception.status, cm.exception.code), (409, "not_retryable"))

    def test_a_run_that_did_not_fail_is_refused(self):
        e = self.refused_retry(run=RUN)
        self.assertEqual((e.status, e.code), (409, "not_retryable"))

    def test_someone_who_does_not_maintain_the_repository_is_refused(self):
        e = self.refused_retry(pubkey=STRANGER)
        self.assertEqual((e.status, e.code), (403, "not_maintainer"))
        self.assertEqual(self.published, [])

    def test_a_trigger_for_anything_else_is_refused(self):
        self.assertEqual(self.refused_retry(kind=1).code, "bad_trigger")
        self.assertEqual(self.refused_retry(tags=[["p", "f" * 64], ["c", "e" * 40]]).code, "bad_trigger")

    def test_an_old_or_badly_signed_trigger_is_refused(self):
        self.assertEqual(self.refused_retry(created_at=NOW - 61).code, "auth_expired")
        self.assertEqual(self.refused_retry(sig="bad").code, "auth_bad_signature")
        self.assertEqual(self.published, [])

    def test_a_run_is_retried_once_in_ten_minutes(self):
        self.retry()
        e = self.refused_retry(eid="f2")
        self.assertEqual((e.status, e.code), (409, "already_retried"))
        self.actions.now = lambda: NOW + 601
        self.retry(eid="f3", created_at=NOW + 600)
        self.assertEqual(len(self.published), 2)

    def test_no_relay_taking_it_is_a_502_and_the_run_can_be_retried_again(self):
        self.actions.publish = lambda event: 0
        e = self.refused_retry()
        self.assertEqual((e.status, e.code), (502, "not_published"))
        self.actions.publish = self.publish
        self.retry(eid="f2")
        self.assertEqual(len(self.published), 1)


if __name__ == "__main__":
    unittest.main()
