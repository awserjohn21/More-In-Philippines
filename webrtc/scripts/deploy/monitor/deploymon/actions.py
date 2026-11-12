"""The page's Cancel and Deploy buttons: a maintainer's signed press becomes a request file for the mini PC.

The monitor holds no Docker socket and no Google key, so it cannot stop a CI run or deploy
anything itself. It checks the press instead: a NIP-98 event the browser's Nostr extension
signed for this exact URL and body, under a minute old, used once, from a maintainer of the
repository it touches. Then it writes one JSON file into the request folder, where a
systemd path unit on the host starts the helper that acts on it (ci-cancel.sh,
manual-deploy-test.sh). Plain HTTP on the LAN is why each signature is bound to one request
and one minute: a copy overheard on the network cannot do anything else, or anything later.
"""

import base64
import binascii
import hashlib
import json
import os
import re
import subprocess
import threading
import time
from pathlib import Path

KIND_HTTP_AUTH = 27235
KIND_TRIGGER = 9840
# Two maintainers pressing Retry on the same red run would queue it twice.
RETRY_GAP_SECS = 10 * 60
MAX_AGE_SECS = 60
MAX_BODY = 4096
RUN_ID = re.compile(r"^[0-9a-f]{64}$")
SHA = re.compile(r"^[0-9a-f]{40}$")
EVENT_ID = re.compile(r"^[0-9a-f]{1,64}$")
# The helpers print the name into the journal, where the monitor reads deploys back
# line by line; a newline in a profile name could forge a "deployed" line.
_UNSAFE_NAME = re.compile(r"[^\w .@-]")


class Refused(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message

    def body(self):
        return {"error": self.message, "code": self.code, "details": None}


def nak_verify(event):
    r = subprocess.run(["nak", "verify"], input=json.dumps(event), capture_output=True, text=True, timeout=10)
    return r.returncode == 0


def check_auth(header, method, url, body, now, verify):
    if not header or not header.startswith("Nostr "):
        raise Refused(401, "auth_missing", "Sign the request with your Nostr extension.")
    try:
        event = json.loads(base64.b64decode(header[6:], validate=True))
    except (binascii.Error, ValueError):
        raise Refused(401, "auth_malformed", "The signature could not be read.") from None
    if not isinstance(event, dict) or event.get("kind") != KIND_HTTP_AUTH or not isinstance(event.get("tags"), list):
        raise Refused(401, "auth_malformed", "The signature could not be read.")
    tags = {t[0]: t[1] for t in event["tags"] if isinstance(t, list) and len(t) >= 2 and isinstance(t[0], str)}
    if (tags.get("u") != url or str(tags.get("method", "")).upper() != method
            or tags.get("payload") != hashlib.sha256(body).hexdigest()):
        raise Refused(401, "auth_wrong_request", "The signature is for a different request.")
    created = event.get("created_at")
    if not isinstance(created, int) or abs(now - created) > MAX_AGE_SECS:
        raise Refused(401, "auth_expired", "The signature is more than a minute old; check this computer's clock.")
    if not verify(event):
        raise Refused(401, "auth_bad_signature", "The signature does not match.")
    return event


def nak_publish(relays):
    def publish(event):
        """How many relays took the event. nak signs an event whose signature fails with a key of
        its own, so the event it printed must be the one it was given, or nothing counts."""
        p = subprocess.run(["nak", "event", *relays], input=json.dumps(event), capture_output=True, text=True, timeout=30)
        try:
            sent = json.loads(p.stdout.splitlines()[0])
        except (ValueError, IndexError):
            return 0
        if sent.get("id") != event.get("id"):
            return 0
        return (p.stdout + p.stderr).count("... success")
    return publish


class Actions:
    """`world` answers what the monitor knows: maintainers(repo), run(id), running_runs(),
    has_commit(sha), name(pubkey), retry_template(run_id)."""

    def __init__(self, spool, world, online_repo, verify=nak_verify, now=time.time, publish=None):
        self.spool = Path(spool)
        self.world = world
        self.online_repo = online_repo
        self.verify = verify
        self.now = now
        self.publish = publish
        self._retried = {}
        self.lock = threading.Lock()
        self.seen = {}
        # run id -> who pressed Cancel, since ngit-ci shows a cancelled run only as failed.
        # In memory: a monitor restart forgets it, and the board keeps only two days anyway.
        self._cancelled = {}
        # run id -> {"request", "sent_at", "act"}: kept until the run ends, because a press
        # before ngit-ci starts the run's act finds nothing to stop (2026-11-06).
        self._pending = {}

    def enabled(self):
        return (self.spool / "ci").is_dir() and (self.spool / "deploy").is_dir()

    def cancelled(self):
        return dict(self._cancelled)

    def waiting(self, started):
        """Cancelled runs whose act has not started yet, so nothing could be stopped."""
        with self.lock:
            return [run_id for run_id in self._pending if started(run_id) is None]

    def resend_cancels(self, unfinished, started):
        """Sends a pending cancel again for each act started since it was sent; the run ids sent."""
        sent = []
        with self.lock:
            self._pending = {r: p for r, p in self._pending.items() if r in unfinished}
            for run_id, p in self._pending.items():
                s = started(run_id)
                if s is None or s < p["sent_at"] or s == p["act"]:
                    continue
                p["act"] = s
                self._spool("ci", f"resend-{run_id[:16]}-{s}", {**p["request"], "runs": [run_id], "at": int(self.now())})
                sent.append(run_id)
        return sent

    def handle(self, name, header, url, body):
        handlers = {"cancel": self.cancel, "cancel-all": self.cancel_all, "deploy-test": self.deploy_test}
        if name not in handlers:
            raise Refused(404, "not_found", f"No action {name!r}.")
        if not self.enabled():
            raise Refused(503, "actions_off", "Buttons are off: the mini PC has no request folder for them.")
        event = check_auth(header, "POST", url, body, int(self.now()), self.verify)
        try:
            payload = json.loads(body or b"{}")
        except ValueError:
            raise Refused(400, "bad_request", "The request body is not JSON.") from None
        if not isinstance(payload, dict):
            raise Refused(400, "bad_request", "The request body is not a JSON object.")
        self._once(event)
        return handlers[name](event, payload)

    def retry_template(self, run_id):
        template = self.world.retry_template(run_id) if isinstance(run_id, str) and RUN_ID.match(run_id) else None
        if not template:
            raise Refused(409, "not_retryable", "Only a finished run that did not pass can be retried.")
        return template

    def retry(self, body):
        """Publishes a maintainer's signed Manual Trigger for a failed run.

        The trigger itself is the signature, so no NIP-98 event rides along; it is held to the
        same minute and single use, and must be exactly the run's template, so a signature for
        one run cannot start another. The coordinator checks the signer again on its side.
        """
        try:
            payload = json.loads(body or b"{}")
        except ValueError:
            raise Refused(400, "bad_request", "The request body is not JSON.") from None
        if not isinstance(payload, dict) or not isinstance(payload.get("event"), dict):
            raise Refused(400, "bad_request", "Send the run and its signed trigger.")
        run_id, event = payload.get("run"), payload["event"]
        template = self.retry_template(run_id)
        if (event.get("kind") != KIND_TRIGGER or event.get("tags") != template["tags"]
                or event.get("content") != template["content"]):
            raise Refused(400, "bad_trigger", "The signed trigger does not match that run.")
        created = event.get("created_at")
        if not isinstance(created, int) or abs(int(self.now()) - created) > MAX_AGE_SECS:
            raise Refused(401, "auth_expired", "The signature is more than a minute old; check this computer's clock.")
        if not EVENT_ID.match(str(event.get("id") or "")) or not isinstance(event.get("pubkey"), str):
            raise Refused(401, "auth_malformed", "The signature could not be read.")
        if not self.verify(event):
            raise Refused(401, "auth_bad_signature", "The signature does not match.")
        run = self.world.run(run_id)
        if not run or not self._maintains(event["pubkey"], run["repo"]):
            raise Refused(403, "not_maintainer", f"Only a maintainer of {run['repo'] if run else 'its repository'} can retry its runs.")
        with self.lock:
            last = self._retried.get(run_id)
            if last is not None and self.now() - last < RETRY_GAP_SECS:
                raise Refused(409, "already_retried", "This run was retried in the last 10 minutes; its new run is on the way.")
        self._once(event)
        if not self.publish:
            raise Refused(503, "actions_off", "The monitor has no relays to publish to.")
        relays = self.publish(event)
        if not relays:
            raise Refused(502, "not_published", "No relay took the trigger; try again.")
        with self.lock:
            self._retried[run_id] = self.now()
        return {"run": run_id, "trigger": event["id"], "relays": relays}

    def _once(self, event):
        with self.lock:
            now = self.now()
            self.seen = {k: v for k, v in self.seen.items() if v > now - 2 * MAX_AGE_SECS}
            if event.get("id") in self.seen:
                raise Refused(401, "auth_replayed", "This signature was already used; press the button again.")
            self.seen[event.get("id")] = now

    def _maintains(self, pubkey, repo):
        found = self.world.maintainers(repo)
        if found is None:
            raise Refused(503, "maintainers_unknown", f"{repo}'s maintainers have not been read from the relays yet; "
                                                      "try again in a minute.")
        return pubkey in found

    def _write(self, kind, event, request):
        signer = event["pubkey"]
        name = _UNSAFE_NAME.sub("", self.world.name(signer) or "")[:40].strip() or signer[:12]
        request = {**request, "by": signer, "name": name, "at": int(self.now())}
        eid = event.get("id") or ""
        if not EVENT_ID.match(eid):
            raise Refused(401, "auth_malformed", "The signature could not be read.")
        self._spool(kind, eid, request)
        if request["action"] == "cancel":
            self._cancelled = {**self._cancelled, **{r: name for r in request["runs"]}}
            with self.lock:
                for r in request["runs"]:
                    self._pending[r] = {"request": request, "sent_at": request["at"], "act": None}

    def _spool(self, kind, stem, request):
        folder = self.spool / kind
        # Written aside and renamed: the path unit's *.json glob must never see half a file.
        tmp = folder / f".{stem}.tmp"
        tmp.write_text(json.dumps(request))
        os.replace(tmp, folder / f"{stem}.json")

    def cancel(self, event, payload):
        run_id = payload.get("run")
        if not isinstance(run_id, str) or not RUN_ID.match(run_id):
            raise Refused(400, "bad_request", "A run id is 64 hex characters.")
        run = self.world.run(run_id)
        # A queued run has no act to stop yet; its cancel waits in _pending and is sent when act starts.
        if not run or run.get("state") not in ("running", "queued"):
            raise Refused(409, "not_running", "That run has already finished.")
        if not self._maintains(event["pubkey"], run["repo"]):
            raise Refused(403, "not_maintainer", f"Only a maintainer of {run['repo']} can cancel its runs.")
        self._write("ci", event, {"action": "cancel", "runs": [run_id]})
        return {"runs": [run_id], "skipped": 0}

    def cancel_all(self, event, payload):
        running = self.world.running_runs()
        if not running:
            raise Refused(409, "nothing_running", "No run is running.")
        mine = [r["id"] for r in running if self._maintains(event["pubkey"], r["repo"])]
        if not mine:
            raise Refused(403, "not_maintainer", "You maintain none of the repositories whose runs are running.")
        self._write("ci", event, {"action": "cancel", "runs": mine})
        return {"runs": mine, "skipped": len(running) - len(mine)}

    def deploy_test(self, event, payload):
        sha = payload.get("sha")
        if not isinstance(sha, str) or not SHA.match(sha):
            raise Refused(400, "bad_request", "A commit id is 40 hex characters.")
        skip_ci = payload.get("skip_ci", False)
        if not isinstance(skip_ci, bool):
            raise Refused(400, "bad_request", "skip_ci is true or false.")
        if not self._maintains(event["pubkey"], self.online_repo):
            raise Refused(403, "not_maintainer", f"Only a maintainer of {self.online_repo} can deploy.")
        if not self.world.has_commit(sha):
            raise Refused(409, "unknown_commit", "That commit is not in the repository.")
        self._write("deploy", event, {"action": "deploy-test", "sha": sha, "skip_ci": skip_ci})
        return {"sha": sha, "skip_ci": skip_ci}
