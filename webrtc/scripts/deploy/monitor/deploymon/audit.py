"""Who acted as cd-deployer, from Google Cloud's audit log (optional).

Every maintainer deploy borrows cd-deployer (deploy-lib.sh's
act_as_cd_deployer), and Google logs each GenerateAccessToken with the
person's own account. Matching those to the moment a server's version changed
names who deployed. Off unless a read-only key file is mounted.
"""

import base64
import json
import os
import subprocess
import tempfile
import time
import urllib.parse
import urllib.request
from datetime import datetime

SCOPE = "https://www.googleapis.com/auth/logging.read"


def _b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def signed_assertion(sa, scope, now=None):
    """An RS256 JWT for Google's token endpoint, signed with openssl: the
    standard library has no RSA, and openssl is already in the image."""
    now = int(now if now is not None else time.time())
    header = _b64(json.dumps({"alg": "RS256", "typ": "JWT"}).encode())
    claims = _b64(json.dumps({"iss": sa["client_email"], "scope": scope, "aud": sa["token_uri"],
                              "iat": now, "exp": now + 3600}).encode())
    signing_input = f"{header}.{claims}".encode()
    fd, key_path = tempfile.mkstemp()
    try:
        with os.fdopen(fd, "w") as f:
            f.write(sa["private_key"])
        sig = subprocess.run(["openssl", "dgst", "-sha256", "-sign", key_path], input=signing_input,
                             capture_output=True, check=True).stdout
    finally:
        os.unlink(key_path)
    return f"{header}.{claims}.{_b64(sig)}"


def parse_impersonations(doc):
    out = []
    for e in (doc or {}).get("entries", []):
        try:
            who = e["protoPayload"]["authenticationInfo"]["principalEmail"]
            when = datetime.fromisoformat(e["timestamp"].replace("Z", "+00:00"))
        except (KeyError, TypeError, ValueError):
            continue
        out.append((when, who))
    return out


def who_deployed(impersonations, changed_at, last_seen_before, window):
    """Everyone who borrowed the account from `window` before the old version
    was last seen until the new one appeared, newest first."""
    since = (last_seen_before or changed_at) - window
    names = []
    for when, who in sorted(impersonations, reverse=True):
        if since <= when <= changed_at and who not in names:
            names.append(who)
    return names


class AuditClient:
    def __init__(self, key_file, project, deploy_sa):
        with open(key_file) as f:
            self.sa = json.load(f)
        self.project = project
        self.deploy_sa = deploy_sa
        self._token = None
        self._token_expires = 0

    def _access_token(self):
        if self._token and time.time() < self._token_expires - 60:
            return self._token
        body = urllib.parse.urlencode({
            "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
            "assertion": signed_assertion(self.sa, SCOPE),
        }).encode()
        with urllib.request.urlopen(self.sa["token_uri"], data=body, timeout=20) as r:
            tok = json.load(r)
        self._token = tok["access_token"]
        self._token_expires = time.time() + tok.get("expires_in", 3600)
        return self._token

    def impersonations(self, since):
        log_filter = (
            'protoPayload.methodName="GenerateAccessToken" '
            f'AND resource.labels.email_id="{self.deploy_sa}" '
            f'AND timestamp>="{since.isoformat()}"'
        )
        req = urllib.request.Request(
            "https://logging.googleapis.com/v2/entries:list",
            data=json.dumps({"resourceNames": [f"projects/{self.project}"], "filter": log_filter,
                             "orderBy": "timestamp desc", "pageSize": 200}).encode(),
            headers={"Authorization": f"Bearer {self._access_token()}", "Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=30) as r:
            return parse_impersonations(json.load(r))
