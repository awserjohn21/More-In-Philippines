"""What the monitor itself has seen, kept across restarts in one JSON file.

Production is deployed from a maintainer's laptop, so the moment its version
changes is the only deploy time anything on the mini PC can know.
"""

import json
import os
from datetime import datetime

NOT_DONE = ("none", "running", "unknown")


def _iso(dt):
    return dt.isoformat() if dt else None


def _dt(s):
    return datetime.fromisoformat(s) if s else None


class History:
    def __init__(self, path, keep=50):
        self.path = path
        self.keep = keep
        try:
            with open(path) as f:
                data = json.load(f)
            if not isinstance(data, dict):
                raise ValueError
        except (OSError, ValueError):
            data = {}
        self.servers = data.get("servers", {})
        self.ci = data.get("ci", {})

    def save(self):
        tmp = f"{self.path}.tmp"
        with open(tmp, "w") as f:
            json.dump({"servers": self.servers, "ci": self.ci}, f, indent=1)
        os.replace(tmp, self.path)

    def observe_server(self, env, version, now):
        if version is None:
            return
        s = self.servers.setdefault(env, {"current": None, "changes": []})
        cur = s["current"]
        if cur is None:
            s["current"] = {"version": version, "changed_at": None, "last_seen_before": None, "last_seen": _iso(now)}
        elif cur["version"] == version:
            cur["last_seen"] = _iso(now)
        else:
            change = {"version": version, "previous": cur["version"], "changed_at": _iso(now),
                      "last_seen_before": cur["last_seen"]}
            s["changes"] = (s["changes"] + [change])[-self.keep:]
            s["current"] = {"version": version, "changed_at": _iso(now),
                            "last_seen_before": cur["last_seen"], "last_seen": _iso(now)}

    def current(self, env):
        cur = self.servers.get(env, {}).get("current")
        if not cur:
            return None
        return {"version": cur["version"], "changed_at": _dt(cur["changed_at"]),
                "last_seen_before": _dt(cur["last_seen_before"])}

    def changes(self, env):
        return [{"version": c["version"], "previous": c["previous"], "changed_at": _dt(c["changed_at"]),
                 "last_seen_before": _dt(c["last_seen_before"])}
                for c in self.servers.get(env, {}).get("changes", [])]

    def observe_ci(self, sha, state, now):
        c = self.ci.setdefault(sha, {"first_seen": _iso(now), "started": None, "ended": None, "state": None})
        if state == "running" and not c["started"]:
            c["started"] = _iso(now)
        if state not in NOT_DONE and not c["ended"]:
            c["ended"] = _iso(now)
        c["state"] = state
        if len(self.ci) > self.keep:
            for old in sorted(self.ci, key=lambda k: self.ci[k]["first_seen"])[: len(self.ci) - self.keep]:
                del self.ci[old]

    def ci_started(self, sha):
        return _dt(self.ci.get(sha, {}).get("started"))

    def ci_first_seen(self, sha):
        return _dt(self.ci.get(sha, {}).get("first_seen"))

    def ci_durations(self):
        out = []
        for c in sorted(self.ci.values(), key=lambda c: c["first_seen"]):
            if c["started"] and c["ended"]:
                out.append((_dt(c["ended"]) - _dt(c["started"])).total_seconds())
        return out
