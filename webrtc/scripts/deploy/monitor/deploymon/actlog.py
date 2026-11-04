"""Splits an act job log, as ngit-ci publishes it in a Job Result, into steps.

act marks each step with "⭐ Run <name>" and ends it with "✅  Success - <name> [time]"
or "❌  Failure - …"; the page shows the steps the way GitHub Actions does. ngit-ci can
publish only the tail of a long log, so output before the first marker is a step of its own.
"""

import re

_START = re.compile(r"^⭐ Run (?:(Main|Pre|Post) )?(.+)$")
_END = re.compile(r"^\s*(?:✅|❌)\s+(Success|Failure) - .*?(?:\[([^\]]+)\])?$")
_UNITS = {"h": 3600, "m": 60, "s": 1, "ms": .001, "us": 1e-6, "µs": 1e-6, "ns": 1e-9}


def go_secs(text):
    """Seconds in a Go duration such as 491.5ms, 13.4s or 1m2.5s."""
    parts = re.findall(r"([\d.]+)(ms|us|µs|ns|h|m|s)", text or "")
    return round(sum(float(n) * _UNITS[u] for n, u in parts), 3) if parts else None


def parse_act_log(text):
    steps, cur = [], None
    for raw in (text or "").split("\n"):
        line = raw.rstrip()
        if not line.strip():
            continue
        start = _START.match(line.strip())
        if start:
            kind, name = start.groups()
            cur = {"name": name if kind in (None, "Main") else f"{kind} {name}", "state": "unknown", "secs": None, "lines": []}
            steps.append(cur)
            continue
        if cur is None:
            cur = {"name": "Earlier output", "state": "unknown", "secs": None, "lines": []}
            steps.append(cur)
        end = _END.match(line)
        if end:
            cur["state"] = "success" if end.group(1) == "Success" else "failure"
            cur["secs"] = go_secs(end.group(2))
        cur["lines"].append(line)
    # A log with no step markers at all is still worth reading whole.
    if len(steps) == 1 and steps[0]["name"] == "Earlier output":
        steps[0]["name"] = "Log"
    return steps
