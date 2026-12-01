"""What each container on dev-1 is doing, read through docker-socket-proxy, which allows
only GET /containers/*. The monitor never sees the Docker socket itself, so a bug here
cannot start, stop or delete anything. An unreachable proxy shows on the Docker tab as
an error; it never stops the rest of the monitor."""

import json
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

STOPPED = ("exited", "created", "dead")
# One-shot stats wait about a second per container for a second CPU sample; side by side
# a snapshot of ~20 running containers stays near two seconds.
STATS_WORKERS = 8


def cpu_percent(s):
    """CPU as docker stats shows it: 100 means one core busy."""
    try:
        cpu, pre = s["cpu_stats"], s["precpu_stats"]
        delta = cpu["cpu_usage"]["total_usage"] - pre["cpu_usage"]["total_usage"]
        system = cpu["system_cpu_usage"] - pre["system_cpu_usage"]
        cpus = cpu.get("online_cpus") or len(cpu["cpu_usage"].get("percpu_usage") or []) or 1
    except (KeyError, TypeError):
        return None
    if system <= 0:
        return None
    return round(delta / system * cpus * 100, 2)


def mem_used(s):
    """Memory less the page cache, as docker stats counts it; the cache is given back on demand."""
    m = (s or {}).get("memory_stats") or {}
    if "usage" not in m:
        return None
    st = m.get("stats") or {}
    return m["usage"] - st.get("inactive_file", st.get("total_inactive_file", 0))


def _name(c):
    return ((c.get("Names") or ["/?"])[0]).lstrip("/")


def is_leftover(c, now):
    """A stopped CI or buildx container over an hour old: ci-docker-prune missed it."""
    name = _name(c)
    if c.get("State") not in STOPPED or not (name.startswith("ci-") or "buildx_buildkit" in name):
        return False
    return (now.timestamp() - (c.get("Created") or now.timestamp())) > 3600


def _health(c):
    status = c.get("Status") or ""
    for word in ("unhealthy", "healthy", "health: starting"):
        if "(" + word + ")" in status:
            return word.replace("health: ", "")
    return "up" if c.get("State") == "running" else c.get("State") or "unknown"


def summarize(containers, stats_by_id, now):
    out = []
    for c in containers:
        s = stats_by_id.get(c.get("Id"))
        mem = (s or {}).get("memory_stats") or {}
        out.append({
            "name": _name(c), "image": c.get("Image"), "state": c.get("State"), "status": c.get("Status"),
            "project": (c.get("Labels") or {}).get("com.docker.compose.project"),
            "health": _health(c), "created": datetime.fromtimestamp(c.get("Created") or 0, now.tzinfo).isoformat(),
            "cpu_pct": cpu_percent(s) if s else None, "mem_bytes": mem_used(s) if s else None,
            "mem_limit": mem.get("limit"), "leftover": is_leftover(c, now),
        })
    out.sort(key=lambda c: (c["state"] != "running", c["name"]))
    running = sum(c["state"] == "running" for c in out)
    return {"running": running, "stopped": len(out) - running, "leftover": sum(c["leftover"] for c in out),
            "containers": out}


class Docker:
    def __init__(self, url="http://docker-proxy:2375", get=None, timeout=10):
        self.url, self.timeout = url.rstrip("/"), timeout
        self.get = get or self._get

    def _get(self, path):
        with urllib.request.urlopen(self.url + path, timeout=self.timeout) as r:
            return json.loads(r.read())

    def _stats(self, cid):
        try:
            return cid, self.get(f"/containers/{cid}/stats?stream=false")
        except Exception:
            return cid, None

    def snapshot(self, now=None):
        now = now or datetime.now(timezone.utc)
        try:
            containers = self.get("/containers/json?all=1")
        except Exception as e:
            return {"ok": False, "error": f"docker-socket-proxy did not answer: {e}", "at": now.isoformat()}
        running = [c["Id"] for c in containers if c.get("State") == "running"]
        with ThreadPoolExecutor(max_workers=STATS_WORKERS) as pool:
            stats = {cid: s for cid, s in pool.map(self._stats, running) if s}
        return {"ok": True, "at": now.isoformat(), **summarize(containers, stats, now)}
