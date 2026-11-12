"""The CI board: what ngit-ci's coordinator is running, what waits, what ended.

Built from the coordinator's own signed events, so it needs neither serverlan
nor its Docker socket: Workflow Progress (39842, replaced as a run is queued,
starts and ends, and expiring within 30 minutes so a crashed coordinator's
markers clear themselves), Workflow Result (9842), Job Result (9841) and the
coordinator's Advertisement (19843), its heartbeat.
"""

import json
import threading
from datetime import datetime, timedelta
from statistics import median

KIND_TRIGGER = 9840
KIND_JOB_RESULT = 9841
KIND_RESULT = 9842
KIND_PROGRESS = 39842
KIND_ADVERT = 19843
KIND_LABEL = 1985
KINDS =(KIND_JOB_RESULT, KIND_RESULT, KIND_PROGRESS, KIND_ADVERT)
# Fifteen minutes until the board has seen a green run of that repository.
DEFAULT_SECS = 15 * 60
RECENT_RUNS = 5
# The advertisement's own lifetime; a coordinator with queued or running work
# also renews its progress markers well inside it.
HEARTBEAT_SECS = 30 * 60
GREEN = ("success", "skipped", "neutral")
QUOTE_MARKERS = ("service-request", "manual-trigger")

_BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"


def _polymod(values):
    gen = (0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3)
    chk = 1
    for v in values:
        top = chk >> 25
        chk = (chk & 0x1ffffff) << 5 ^ v
        for i in range(5):
            chk ^= gen[i] if (top >> i) & 1 else 0
    return chk


def _bech32(hrp, data):
    words, acc, bits = [], 0, 0
    for byte in data:
        acc = acc << 8 | byte
        bits += 8
        while bits >= 5:
            bits -= 5
            words.append(acc >> bits & 31)
    if bits:
        words.append(acc << (5 - bits) & 31)
    expanded = [ord(c) >> 5 for c in hrp] + [0] + [ord(c) & 31 for c in hrp]
    mod = _polymod(expanded + words + [0] * 6) ^ 1
    checksum = [mod >> 5 * (5 - i) & 31 for i in range(6)]
    return hrp + "1" + "".join(_BECH32[w] for w in words + checksum)


def decode_npub(npub):
    hrp, _, rest = npub.lower().rpartition("1")
    words = [_BECH32.index(c) for c in rest]
    expanded = [ord(c) >> 5 for c in hrp] + [0] + [ord(c) & 31 for c in hrp]
    if hrp != "npub" or _polymod(expanded + words) != 1:
        raise ValueError(f"not an npub: {npub}")
    acc, bits, out = 0, 0, bytearray()
    for w in words[:-6]:
        acc = acc << 5 | w
        bits += 5
        if bits >= 8:
            bits -= 8
            out.append(acc >> bits & 255)
    return out.hex()


def encode_npub(hex_pubkey):
    return _bech32("npub", bytes.fromhex(hex_pubkey))


def encode_nevent(hex_id):
    return _bech32("nevent", bytes([0, 32]) + bytes.fromhex(hex_id))


def author_name(author, names):
    """A commit author as the team knows them: the profile name behind an npub, once one is published."""
    if author and author.startswith("npub1"):
        try:
            return names.get(decode_npub(author)) or author
        except ValueError:
            return author
    return author or None


def pr_title(event):
    subject = next((t[1] for t in event.get("tags", []) if t[0] == "subject" and len(t) > 1), None)
    if subject:
        return subject[:160]
    first = (event.get("content") or "").strip().split("\n", 1)[0]
    return first[:160] or None


def pr_renames(events, allowed, known=None):
    """The newest `ngit pr set-subject` rename of each PR in `allowed`, as {pr: (created_at, subject)}.

    `allowed` maps a PR to who may rename it: ngit lets only its author and the
    repository's maintainers, but a relay takes a label from anyone. `known` is
    kept unless a newer rename arrives, because a relay that fails answers with
    nothing, and that must not put the old title back.
    """
    out = {pr: v for pr, v in (known or {}).items() if pr in allowed}
    for e in events:
        t = _tags(e)
        if e.get("kind") != KIND_LABEL or ["#subject"] not in [v[:1] for v in t.get("L", [])]:
            continue
        subject = next((v[0] for v in t.get("l", []) if len(v) > 1 and v[1] == "#subject" and v[0]), None)
        pr = _first(t, "e")
        if not subject or pr not in allowed or e.get("pubkey") not in allowed[pr]:
            continue
        if pr not in out or e["created_at"] > out[pr][0]:
            out[pr] = (e["created_at"], subject[:160])
    return out


def repo_maintainers(event):
    return {event.get("pubkey"), *(p for v in _tags(event).get("maintainers", []) for p in v)} - {None}


def profile_name(event):
    try:
        meta = json.loads(event.get("content") or "")
    except ValueError:
        return None
    if not isinstance(meta, dict):
        return None
    return meta.get("display_name") or meta.get("name") or None


def _tags(event):
    out = {}
    for t in event.get("tags", []):
        if t:
            out.setdefault(t[0], []).append(t[1:])
    return out


def _first(tags, name):
    values = tags.get(name)
    return values[0][0] if values and values[0] else None


def _int(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _run_id_of_job(tags):
    for q in tags.get("q", []):
        if q and q[0].startswith(f"{KIND_PROGRESS}:"):
            return q[0].rsplit(":", 1)[-1]
    return None


def _job_quotes(tags):
    """(job, conclusion or None) for every Job Result a run quotes."""
    out = []
    for q in tags.get("q", []):
        if len(q) >= 4 and ":" not in q[0] and q[3] not in QUOTE_MARKERS:
            out.append((q[3], q[4] if len(q) > 4 else None))
    return out


class _Run:
    def __init__(self, event, finished):
        t = _tags(event)
        a = _first(t, "a") or ""
        parts = a.split(":", 2)
        self.event = event
        self.owner = parts[1] if len(parts) == 3 else None
        self.repo = parts[2] if len(parts) == 3 else a
        self.commit = _first(t, "c")
        self.workflow = _first(t, "w")
        self.trigger = _first(t, "o")
        self.ref = next((r[0] for r in t.get("r", []) if r and r[0].startswith("refs/")), None)
        self.pr = _first(t, "E") if _first(t, "K") == "1618" else None
        self.pr_author = _first(t, "P") if self.pr else None
        self.queued_at = _int(_first(t, "queued_at"))
        self.started_at = _int(_first(t, "started_at"))
        self.expires = _int(_first(t, "expiration"))
        self.quotes = _job_quotes(t)
        status = _first(t, "status")
        conclusion = _first(t, "conclusion")
        if finished or status == "concluded":
            self.state = conclusion or "unknown"
            self.finished_at = event["created_at"]
        else:
            self.state = "running" if status == "in_progress" else "queued"
            self.finished_at = None
        if self.id_tag(t) is None:
            raise ValueError("no run id")
        self.id = self.id_tag(t)

    @staticmethod
    def id_tag(t):
        d = _first(t, "d")
        if d:
            return d
        return next((r[0] for r in t.get("r", []) if r and not r[0].startswith("refs/")), None)

    @property
    def key(self):
        return self.repo, self.workflow

    @property
    def order(self):
        return self.queued_at or self.started_at or self.event["created_at"]

    @property
    def secs(self):
        if self.finished_at and self.started_at:
            return self.finished_at - self.started_at
        return None


class Board:
    def __init__(self, coordinator, labels, capacity=2, web="https://gitworkshop.dev", relay_host="relay.ngit.dev"):
        self.coordinator = coordinator
        self.labels = dict(labels)
        self.capacity = capacity
        self.web = web
        self.relay_host = relay_host
        self.lock = threading.Lock()
        self.seen = set()
        self.progress = {}
        self.results = {}
        self.jobs = {}
        self.advert = None
        self.last_activity = None
        self.slot_of = {}

    def add(self, event):
        """Takes one event; True when it is new and changes the board."""
        if event.get("pubkey") != self.coordinator or event.get("kind") not in KINDS:
            return False
        with self.lock:
            if event["id"] in self.seen:
                return False
            self.seen.add(event["id"])
            self.last_activity = max(self.last_activity or 0, event["created_at"])
            kind, t = event["kind"], _tags(event)
            if kind == KIND_ADVERT:
                if not self.advert or event["created_at"] >= self.advert["created_at"]:
                    self.advert = event
            elif kind == KIND_JOB_RESULT:
                run_id = _run_id_of_job(t)
                if not run_id:
                    return False
                self.jobs.setdefault(run_id, {})[event["id"]] = event
            else:
                run_id = _Run.id_tag(t)
                if not run_id:
                    return False
                store = self.results if kind == KIND_RESULT else self.progress
                old = store.get(run_id)
                if old and old["created_at"] > event["created_at"]:
                    return False
                store[run_id] = event
            return True

    def prune(self, before):
        cutoff = before.timestamp()
        with self.lock:
            for store in (self.progress, self.results):
                for run_id in [k for k, e in store.items() if e["created_at"] < cutoff]:
                    del store[run_id]
            for run_id in list(self.jobs):
                kept = {k: e for k, e in self.jobs[run_id].items() if e["created_at"] >= cutoff}
                if kept:
                    self.jobs[run_id] = kept
                else:
                    del self.jobs[run_id]

    def _runs(self, now_ts):
        runs = {}
        for run_id, e in self.results.items():
            try:
                runs[run_id] = _Run(e, finished=True)
            except ValueError:
                continue
        for run_id, e in self.progress.items():
            if run_id in runs:
                continue
            try:
                run = _Run(e, finished=False)
            except ValueError:
                continue
            if run.finished_at is None and run.expires is not None and run.expires <= now_ts:
                continue
            runs[run_id] = run
        return runs

    def job_log(self, run_id, job):
        """The log ngit-ci published with a job's newest result in a run, if it published one."""
        with self.lock:
            found = [e for e in self.jobs.get(run_id, {}).values() if _first(_tags(e), "job") == job]
        return max(found, key=lambda e: e["created_at"]).get("content") or None if found else None

    def wanted(self, prs, names, authors=None, repo=None):
        """PR titles, author names and commit authors the board would show but does not know.

        Commit authors are wanted only for `repo`, the one repository the monitor keeps a copy of.
        """
        authors = authors or {}
        with self.lock:
            runs = self._runs(0).values()
        npubs = set()
        for author in authors.values():
            if author and author.startswith("npub1"):
                try:
                    npubs.add(decode_npub(author))
                except ValueError:
                    pass
        return {"prs": {r.pr for r in runs if r.pr and r.pr not in prs},
                "names": {r.pr_author for r in runs if r.pr_author and r.pr_author not in names}
                         | {k for k in npubs if k not in names},
                "commits": {r.commit for r in runs
                            if repo and r.repo == repo and not r.pr and r.commit and r.commit not in authors}}

    def shown_prs(self):
        """Each PR the board shows, as {pr: (its author, the repository's owner, the repository)}."""
        with self.lock:
            runs = self._runs(0).values()
        return {r.pr: (r.pr_author, r.owner, r.repo) for r in runs if r.pr}

    def unfinished(self):
        with self.lock:
            return {r.id for r in self._runs(datetime.now().timestamp()).values() if not r.finished_at}

    def find(self, run_id, now_ts):
        """One run, in any state, as {id, owner, repo, state}, for the buttons' checks."""
        with self.lock:
            r = self._runs(now_ts).get(run_id)
        return {"id": r.id, "owner": r.owner, "repo": r.repo, "state": r.state} if r else None

    def retry_template(self, run_id):
        """The unsigned Manual Trigger that runs a finished, not green run's workflow again.

        It names the same repository, commit and workflow hash as the run, the way `ngit ci
        trigger` does, so the coordinator runs exactly what failed. A pull request run keeps
        its pull request tags so the new run shows on that pull request; a push run its branch.
        """
        with self.lock:
            e = self.results.get(run_id)
        if not e:
            return None
        try:
            r = _Run(e, finished=True)
        except ValueError:
            return None
        if r.state in GREEN or not r.commit:
            return None
        raw = [t for t in e["tags"] if isinstance(t, list) and t]
        w = next((t for t in raw if t[0] == "w" and len(t) >= 3), None)
        if not w:
            return None
        tags = [["p", self.coordinator], *[t for t in raw if t[0] == "a"], ["c", r.commit], list(w)]
        if r.pr:
            tags += [t for t in raw if t[0] in ("E", "K", "P", "e", "k")]
        elif r.ref:
            tags.append(["r", r.ref])
        tags.append(["alt", "Manual CI workflow trigger"])
        return {"kind": KIND_TRIGGER, "content": "", "tags": tags}

    def running(self):
        """Each running run as {id, owner, repo, state}, for the Cancel buttons' checks."""
        with self.lock:
            runs = self._runs(datetime.now().timestamp()).values()
        return [{"id": r.id, "owner": r.owner, "repo": r.repo, "state": r.state} for r in runs if r.state == "running"]

    def build(self, now, heads, tz, shutdown_at, prs, names, authors=None, renames=None, live=None):
        """`live` is what act has written for each running run so far, from `ActLogs.live()`."""
        with self.lock:
            return _Build(self, now, heads, tz, shutdown_at, prs, names, authors or {}, renames or {},
                          live or {}).state()


class _Build:
    def __init__(self, board, now, heads, tz, shutdown_at, prs, names, authors, renames, live):
        self.b, self.now, self.heads, self.tz = board, now, heads, tz
        self.shutdown_at, self.prs, self.names, self.authors = shutdown_at, prs, names, authors
        self.renames, self.live = renames, live
        self.now_ts = now.timestamp()
        self.runs = self._sorted(board._runs(self.now_ts).values())
        self.warnings = []
        finished = [r for r in self.runs if r.finished_at]
        self.expected_jobs, self.expected_secs = {}, {}
        for r in finished:
            if r.quotes:
                legs = {}
                for name, _ in r.quotes:
                    legs[name] = legs.get(name, 0) + 1
                self.expected_jobs[r.key] = legs
        for key in {r.key for r in finished}:
            green = [r.secs for r in finished if r.key == key and r.state == "success" and r.secs]
            if green:
                self.expected_secs[key] = median(green[-RECENT_RUNS:])

    @staticmethod
    def _sorted(runs):
        return sorted(runs, key=lambda r: (r.order, r.event["created_at"]))

    def loc(self, ts):
        return datetime.fromtimestamp(ts, self.tz).isoformat() if ts else None

    def clock(self, ts):
        return datetime.fromtimestamp(ts, self.tz).strftime("%I:%M %p").lstrip("0")

    def label(self, repo):
        return self.b.labels.get(repo, repo)

    def jobs(self, run):
        expected = self.expected_jobs.get(run.key, {})
        done = {}
        for e in self.b.jobs.get(run.id, {}).values():
            t = _tags(e)
            name = _first(t, "job")
            if name:
                done.setdefault(name, []).append(_first(t, "conclusion") or "unknown")
        if run.finished_at:
            # A finished run quotes every job; one without its Job Result in
            # hand still ran, and the quote carries a failure when there was one.
            quoted = {}
            for name, conclusion in run.quotes:
                quoted.setdefault(name, []).append(conclusion or "success")
            for name, conclusions in quoted.items():
                if len(done.get(name, [])) < len(conclusions):
                    done[name] = conclusions
        started = {}
        if not run.finished_at:
            # A published Job Result is the record; act's own output only runs ahead of it.
            for name, job in self.live.get(run.id, {}).items():
                started[name] = job["legs_started"]
                if len(done.get(name, [])) < len(job["legs_done"]):
                    done[name] = list(job["legs_done"])
        names = list(expected) + sorted(n for n in {*done, *started} if n not in expected)
        out = []
        for name in names:
            got = done.get(name, [])
            total = max(expected.get(name, 0), len(got)) or None
            if any(c not in GREEN for c in got) and (run.finished_at or len(got) >= (total or 0)):
                state = next(c for c in got if c not in GREEN)
            elif got and len(got) >= (total or 0):
                state = "success"
            elif got or started.get(name):
                state = "running"
            else:
                state = "pending" if not run.finished_at else "not-run"
            out.append({"name": name, "legs_done": len(got), "legs_total": total, "state": state})
        return out

    def run(self, r, slot=None, eta_start=None, eta_finish=None):
        jobs = self.jobs(r)
        complete = [j for j in jobs if j["state"] not in ("pending", "running", "not-run")]
        expected = round(self.expected_secs.get(r.key, DEFAULT_SECS))
        if eta_finish is None and r.started_at and not r.finished_at:
            eta_finish = r.started_at + expected
        pr = None
        link = None
        if r.pr:
            renamed = self.renames.get(r.pr)
            pr = {"id": r.pr, "title": (renamed and renamed[1]) or self.prs.get(r.pr) or None,
                  "author": self.names.get(r.pr_author) or (encode_npub(r.pr_author)[:16] + "…" if r.pr_author else None)}
        if r.owner:
            base = f"{self.b.web}/{encode_npub(r.owner)}/{self.b.relay_host}/{r.repo}"
            link = f"{base}/prs/{encode_nevent(r.pr)}" if r.pr else base
        return {
            "id": r.id, "repo": r.repo, "label": self.label(r.repo), "trigger": r.trigger, "ref": r.ref,
            "branch": r.ref.removeprefix("refs/heads/") if r.ref else None,
            "commit": r.commit, "short": r.commit[:8] if r.commit else None, "workflow": r.workflow,
            "pr": pr, "link": link, "state": r.state, "slot": slot,
            # A pull request names who opened it; a push or re-run, whoever wrote (or merged) its commit.
            "author": pr["author"] if pr else author_name(self.authors.get(r.commit), self.names),
            "queued_at": self.loc(r.queued_at), "started_at": self.loc(r.started_at),
            "finished_at": self.loc(r.finished_at), "duration_secs": r.secs, "expected_secs": expected,
            "eta_start": self.loc(eta_start), "eta_finish": self.loc(eta_finish),
            "overdue": bool(eta_finish and not r.finished_at and eta_finish < self.now_ts),
            "jobs": jobs, "jobs_done": len(complete), "jobs_total": len(jobs),
            "failed_jobs": sorted(j["name"] for j in jobs if j["state"] not in GREEN + ("pending", "running", "not-run")),
        }

    def runners(self):
        running = [r for r in self.runs if r.state == "running"]
        alive = {r.id for r in running}
        slots = {k: v for k, v in self.b.slot_of.items() if k in alive}
        for r in sorted(running, key=lambda r: r.started_at or r.order):
            if r.id not in slots:
                free = [s for s in range(1, self.b.capacity + 1) if s not in slots.values()]
                if free:
                    slots[r.id] = free[0]
        self.b.slot_of = slots
        by_slot = {s: r for r in running for s in [slots.get(r.id)] if s}
        extras = [r for r in running if r.id not in slots]
        out, free_at = [], {}
        for s in range(1, self.b.capacity + 1):
            r = by_slot.get(s)
            out.append({"slot": s, "run": self.run(r, slot=s) if r else None})
            finish = datetime.fromisoformat(out[-1]["run"]["eta_finish"]).timestamp() if r else self.now_ts
            free_at[s] = max(finish, self.now_ts)
        if extras:
            self.warnings.append({"level": "warn", "text": (
                f"{len(running)} runs report running but there are only {self.b.capacity} runners. "
                "A marker left by a stopped coordinator clears itself within 30 minutes.")})
        return out, free_at, [self.run(r) for r in extras]

    def queue(self, free_at):
        out = []
        for r in (r for r in self.runs if r.state == "queued"):
            slot = min(free_at, key=lambda s: free_at[s])
            start = free_at[slot]
            finish = start + self.expected_secs.get(r.key, DEFAULT_SECS)
            free_at[slot] = finish
            out.append(self.run(r, eta_start=start, eta_finish=finish))
        return out

    def mains(self):
        out = []
        for repo, label in self.b.labels.items():
            head = self.heads.get(repo)
            on_head = [r for r in self.runs if head and r.commit == head and r.repo == repo]
            # A queued re-run of a commit whose run is still going says less
            # about main than the running one does.
            rank = {"running": 2, "queued": 1}
            pick = max(on_head, key=lambda r: (rank.get(r.state, 0), r.order, r.event["created_at"]), default=None)
            run = self.run(pick) if pick else None
            state = run["state"] if run else ("none" if head else "unknown")
            out.append({"repo": repo, "label": label, "sha": head, "short": head[:8] if head else None,
                        "state": state, "run": run})
            if run and state not in GREEN + ("running", "queued", "unknown"):
                jobs = ", ".join(run["failed_jobs"]) or state
                self.warnings.append({"level": "error", "text": f"CI failed on {label}'s main ({head[:8]}): {jobs}."})
        return out

    def coordinator(self):
        advert = self.b.advert
        expires = _int(_first(_tags(advert), "expiration")) if advert else None
        seen = self.b.last_activity
        online = bool(advert and (expires is None or expires > self.now_ts)) or bool(
            seen and self.now_ts - seen < HEARTBEAT_SECS)
        if not seen:
            self.warnings.append({"level": "warn", "text": (
                "No heartbeat from the CI coordinator yet. If this lasts, serverlan or its ngit-ci may be off, "
                "and nothing queued will start.")})
        elif not online:
            self.warnings.append({"level": "error", "text": (
                f"The CI coordinator on serverlan has been silent since {self.clock(seen)}, "
                "so queued runs will not start. Is serverlan on, and ngit-ci running?")})
        return {"online": online, "seen_at": self.loc(seen), "expires_at": self.loc(expires)}

    def shutdown_checks(self, runs):
        if not self.shutdown_at:
            return
        now = self.now.astimezone(self.tz)
        off = datetime.combine(now.date(), self.shutdown_at, tzinfo=self.tz)
        for r in runs:
            finish = r.get("eta_finish")
            if finish and now < off < datetime.fromisoformat(finish):
                what = f"pull request run ({r['short']})" if r["pr"] else f"{r['trigger']} run ({r['short']})"
                self.warnings.append({"level": "warn", "text": (
                    f"{r['label']}'s {what} is expected to finish around "
                    f"{datetime.fromisoformat(finish).strftime('%I:%M %p').lstrip('0')}, after serverlan usually "
                    f"shuts down ({off.strftime('%I:%M %p').lstrip('0')}); it would be stopped part-way.")})

    def state(self):
        coordinator = self.coordinator()
        runners, free_at, extras = self.runners()
        queue = self.queue(free_at)
        mains = self.mains()
        self.shutdown_checks([r["run"] for r in runners if r["run"]] + queue)
        finished = sorted((r for r in self.runs if r.finished_at), key=lambda r: r.finished_at, reverse=True)
        return {
            "capacity": self.b.capacity,
            "coordinator": coordinator,
            "runners": runners,
            "extra_running": extras,
            "queue": queue,
            "mains": mains,
            "recent": [self.run(r) for r in finished[:30]],
            "typical_secs": {f"{repo}": round(secs) for (repo, _), secs in self.expected_secs.items()},
            "warnings": self.warnings,
        }
