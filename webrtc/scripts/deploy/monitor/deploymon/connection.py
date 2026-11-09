"""The mini PC's internet and relay speeds, for the Connection tab.

The monitor shares the mini PC's line with the CI coordinator, so what it
measures is what the coordinator gets. Each relay and git server answers a
small HTTPS request every round; the internet speed test downloads and uploads
a fixed amount only every `speedtest_every` seconds and never while CI or a
deploy runs, which would both slow them and record a falsely slow line.
"""

import json
import os
import statistics
import subprocess
from datetime import datetime, timedelta
from urllib.parse import urlparse

CURL_FORMAT = ("%{http_code} %{time_namelookup} %{time_pretransfer} %{time_starttransfer} "
               "%{time_total} %{size_download} %{size_upload}")
CURL_TIMED_OUT = 28
KEEP = timedelta(days=30)
NORMAL_WINDOW = timedelta(days=7)
# Fewer than this and one odd result would be "normal"; six speed tests is about three hours on.
MIN_SAMPLES = 6
# A response time under this much above normal is not worth a warning, however many times normal it is.
SLOW_MS_MARGIN = 300
PROBE_TIMEOUT = 15
SPEEDTEST_TIMEOUT = 30


def parse_curl(out, returncode, stderr, direction=None):
    try:
        code, dns, pre, first, total, down, up = out.split()
        dns, pre, first, total = float(dns), float(pre), float(first), float(total)
        down, up = int(float(down)), int(float(up))
    except ValueError:
        return {"ok": False, "error": _curl_error(stderr) or f"curl exit {returncode}"}
    moved = down if direction == "down" else up if direction == "up" else 0
    # A slow line runs out of time mid-transfer; what moved by then is still its speed.
    partial = returncode == CURL_TIMED_OUT and direction and moved > 0
    if not partial and (returncode != 0 or not code.startswith(("2", "3"))):
        return {"ok": False, "error": _curl_error(stderr) or f"HTTP {code}"}
    sample = {"ok": True, "dns_ms": round(dns * 1000)}
    if direction == "up" or first <= 0:
        sample["ms"] = round((pre - dns) * 1000)
    else:
        sample["ms"] = round((first - dns) * 1000)
    if direction == "down":
        sample["mbps"] = _mbps(down, total - first)
    elif direction == "up":
        sample["mbps"] = _mbps(up, total - pre)
    return sample


def _mbps(size, secs):
    return round(size * 8 / secs / 1e6, 2) if secs > 0 else None


def _curl_error(stderr):
    line = (stderr or "").strip().splitlines()[-1:] or [""]
    return line[0].split(") ", 1)[-1].strip()


def speedtest_due(last_at, now, every_secs, busy):
    if busy:
        return False
    return last_at is None or (now - last_at).total_seconds() >= every_secs


def judge(recent, normal, metric):
    """`recent` is one target's samples, oldest first."""
    if not recent:
        return "unknown"
    if not recent[-1]["ok"]:
        if len(recent) < 2 or not recent[-2]["ok"]:
            return "down"
        # One miss is often a blip; the previous answer stands until a second.
        latest = recent[-2]
    else:
        latest = recent[-1]
    if normal is None:
        return "new"
    value, median = latest.get(metric), normal["median"]
    if value is None:
        return "ok"
    if metric == "mbps":
        return "slow" if value < median / 2 else "ok"
    return "slow" if value > median * 2 and value - median > SLOW_MS_MARGIN else "ok"


def _at(sample):
    return datetime.fromisoformat(sample["at"])


class ConnectionLog:
    def __init__(self, path):
        self.path = path
        try:
            with open(path) as f:
                data = json.load(f)
            self.samples = [s for s in data.get("samples", []) if isinstance(s, dict) and "at" in s]
        except (OSError, ValueError, AttributeError):
            self.samples = []

    def add(self, sample):
        self.samples.append(sample)

    def trim(self, now):
        self.samples = [s for s in self.samples if now - _at(s) <= KEEP]

    def save(self):
        tmp = f"{self.path}.tmp"
        with open(tmp, "w") as f:
            json.dump({"samples": self.samples}, f, separators=(",", ":"))
        os.replace(tmp, self.path)

    def of(self, target, since=None):
        return [s for s in self.samples if s["target"] == target and (since is None or _at(s) >= since)]

    def last_at(self, target):
        found = self.of(target)
        return _at(found[-1]) if found else None

    def normal(self, target, metric, now):
        values = sorted(s[metric] for s in self.of(target, now - NORMAL_WINDOW)
                        if s["ok"] and s.get(metric) is not None)
        if len(values) < MIN_SAMPLES:
            return None
        # The band is the middle 80%, so a few odd results don't widen "usual".
        cut = len(values) // 10
        return {"median": round(statistics.median(values), 2), "low": values[cut], "high": values[-1 - cut],
                "count": len(values)}


def speed_text(mbps):
    return f"{mbps:.2f} Mbps" if mbps < 1 else f"{mbps:.1f} Mbps"


def host_of(url):
    return urlparse(url).hostname or url


class Connection:
    def __init__(self, path, relays, git_urls, down_url, up_url, up_bytes, speedtest_every, run=subprocess.run):
        self.log = ConnectionLog(path)
        self.relays = list(dict.fromkeys(relays))
        self.git_urls = list(dict.fromkeys(git_urls))
        self.down_url, self.up_url, self.up_bytes = down_url, up_url, up_bytes
        self.speedtest_every = speedtest_every
        self.run = run
        self.waiting_for_quiet = False

    def curl(self, url, direction=None, headers=(), timeout=PROBE_TIMEOUT):
        args = ["curl", "-sS", "-o", "/dev/null", "-m", str(timeout), "-w", CURL_FORMAT, "-A", "deploy-monitor",
                *[a for h in headers for a in ("-H", h)]]
        payload = None
        if direction == "up":
            # The root filesystem is read-only, so the upload comes from stdin, not a file.
            args += ["--data-binary", "@-"]
            payload = b"\0" * self.up_bytes
        try:
            p = self.run([*args, url], input=payload, capture_output=True, timeout=timeout + 5)
        except (subprocess.TimeoutExpired, OSError) as e:
            return {"ok": False, "error": "timed out" if isinstance(e, subprocess.TimeoutExpired) else str(e)}
        out = p.stdout.decode() if isinstance(p.stdout, bytes) else p.stdout
        err = p.stderr.decode() if isinstance(p.stderr, bytes) else p.stderr
        return parse_curl(out or "", p.returncode, err, direction)

    def record(self, target, now, sample):
        self.log.add({"at": now.isoformat(), "target": target, **sample})

    def round(self, now, busy):
        for url in self.relays:
            # NIP-11's document is the relay's own answer over the same host and TLS as its websocket.
            https = "https://" + url.split("://", 1)[-1]
            self.record(f"relay:{url}", now, self.curl(https, headers=("Accept: application/nostr+json",)))
        for url in self.git_urls:
            self.record(f"git:{url}", now, self.curl(f"{url}/info/refs?service=git-upload-pack", direction="down"))
        due = speedtest_due(self.log.last_at("down"), now, self.speedtest_every, busy=False)
        self.waiting_for_quiet = due and busy
        if due and not busy:
            self.record("down", now, self.curl(self.down_url, direction="down", timeout=SPEEDTEST_TIMEOUT))
            self.record("up", now, self.curl(self.up_url, direction="up", timeout=SPEEDTEST_TIMEOUT))
        self.log.trim(now)
        self.log.save()

    def entry(self, target, name, metric, now):
        recent = self.log.of(target)[-2:]
        normal = self.log.normal(target, metric, now)
        # What judge() weighed: the newest success, standing in for a single miss after it.
        judged = next((r for r in reversed(recent) if r["ok"]), None)
        return {"target": target, "name": name, "metric": metric, "status": judge(recent, normal, metric),
                "latest": recent[-1] if recent else None, "judged": judged, "normal": normal}

    def summary(self, now):
        down = self.entry("down", "Download", "mbps", now)
        up = self.entry("up", "Upload", "mbps", now)
        latency = self.entry("down", "Response time", "ms", now)
        relays = [self.entry(f"relay:{u}", host_of(u), "ms", now) for u in self.relays]
        git = [self.entry(f"git:{u}", host_of(u), "mbps", now) for u in self.git_urls]
        warnings = []
        for e in (down, up):
            if e["status"] == "slow":
                warnings.append({"level": "warn", "text": (
                    f"The mini PC's internet is slower than usual: {e['name'].lower()} {speed_text(e['judged']['mbps'])}, "
                    f"normally {speed_text(e['normal']['median'])}. CI and deploys will take longer.")})
        if down["status"] == "down":
            warnings.append({"level": "warn", "text": (
                f"The internet speed test failed twice: {down['latest'].get('error') or 'no answer'}.")})
        # One line each for every unreachable and every slow server, so a bad line doesn't bury the Overview.
        dead = [f"{e['name']} ({e['latest'].get('error') or 'no answer'})" for e in relays + git if e["status"] == "down"]
        if dead:
            warnings.append({"level": "warn", "text": f"Not answering the mini PC: {', '.join(dead)}."})
        slow = [f"{e['name']} {e['judged']['ms'] / 1000:.1f} s (normally {e['normal']['median'] / 1000:.1f} s)"
                for e in relays if e["status"] == "slow"]
        if slow:
            warnings.append({"level": "warn", "text": f"Relays answering slowly: {', '.join(slow)}."})
        last = self.log.last_at("down")
        return {"internet": {"down": down, "up": up, "latency": latency, "last_speedtest": last.isoformat() if last else None,
                             "every_secs": self.speedtest_every, "waiting_for_quiet": self.waiting_for_quiet,
                             "up_bytes": self.up_bytes},
                "relays": relays, "git": git, "warnings": warnings}

    def series(self, now):
        since = now - NORMAL_WINDOW
        metric = {"down": "mbps", "up": "mbps"}
        out = {}
        for s in self.log.samples:
            if _at(s) < since:
                continue
            m = metric.get(s["target"], "mbps" if s["target"].startswith("git:") else "ms")
            out.setdefault(s["target"], []).append([s["at"], s.get(m) if s["ok"] else None])
        return {"since": since.isoformat(), "series": out}
