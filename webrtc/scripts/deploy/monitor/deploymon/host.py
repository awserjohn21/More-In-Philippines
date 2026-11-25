"""dev-1's own health (load, memory, disks, temperatures and the watched systemd units),
from the JSON a host timer writes every 10 s (deploymon-host.timer runs host-snapshot.sh).
The container reads that file read-only, so it needs no access to systemd or /proc of
the host. A stale file means the timer stopped."""

import json
from datetime import datetime

STALE_SECS = 60
BUSY = ("activating", "deactivating", "reloading", "refreshing")


def unit_kind(u):
    active, result = u.get("ActiveState"), u.get("Result") or "success"
    if active == "failed" or result != "success":
        return "failure"
    if active in BUSY:
        return "running"
    if active == "active":
        return "success"
    return "neutral"


def _since(stamp, tz):
    """systemctl show --timestamp=unix gives "@<epoch>"; empty when the unit never started."""
    try:
        return datetime.fromtimestamp(int(str(stamp).lstrip("@")), tz).isoformat()
    except (TypeError, ValueError):
        return None


def _pct(part, whole):
    return round(part / whole * 100, 1) if whole else None


def read_host(path, now):
    try:
        h = json.loads(path.read_text())
    except FileNotFoundError:
        return {"ok": False, "error": f"No {path.name} yet: is deploymon-host.timer (host-snapshot.sh) installed?"}
    except (OSError, ValueError) as e:
        return {"ok": False, "error": f"{path.name} is unreadable: {e}"}
    age = int(now.timestamp() - h.get("at", 0))
    mem = h.get("mem") or {}
    return {
        **h, "ok": True, "age_secs": age, "stale": age > STALE_SECS,
        "at": datetime.fromtimestamp(h.get("at", 0), now.tzinfo).isoformat(),
        "mem": {**mem, "used_pct": _pct(mem.get("total", 0) - mem.get("available", 0), mem.get("total"))},
        "disks": [{**d, "pct": _pct(d.get("used", 0), d.get("size"))} for d in h.get("disks") or []],
        "units": [{**u, "kind": unit_kind(u), "since": _since(u.get("ActiveEnterTimestamp"), now.tzinfo),
                   "next": _since(u.get("NextElapseUSecRealtime"), now.tzinfo)}
                  for u in h.get("units") or []],
    }