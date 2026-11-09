"""What a running CI run's jobs are doing, read from act's own output as it is written.

ngit-ci publishes every Job Result only when the whole run ends (all of a 16-minute
run's results carried the same second on 2026-11-04), so until then the relays say
nothing per job. The coordinator's act guard copies act's output, one JSON line per
event, to <dir>/<UTC start>-<slot>-<run id>.out as the run goes; the monitor reads that.
"""

import json
import threading
from datetime import datetime, timezone
from pathlib import Path


def _events(lines):
    for line in lines:
        try:
            e = json.loads(line)
        except ValueError:
            continue
        if isinstance(e, dict) and e.get("job") and e.get("jobID"):
            yield e


class _Run:
    def __init__(self, path):
        self.path, self.offset = path, 0
        # act's leg name (one per matrix entry) -> [job id, its conclusion once it ends]
        self.legs = {}


class ActLogs:
    def __init__(self, directory):
        self.dir = Path(directory)
        self.lock = threading.Lock()
        self.runs = {}

    def _file(self, run_id):
        try:
            found = sorted(self.dir.glob(f"*-{run_id}.out"))
        except OSError:
            return None
        # A re-run of the same run id gets a new file; the UTC start in front sorts it last.
        return found[-1] if found else None

    def poll(self, run_ids):
        """Reads what act wrote since the last poll for each of `run_ids`; True when a job started or ended."""
        run_ids = set(run_ids)
        changed = False
        with self.lock:
            for run_id in [r for r in self.runs if r not in run_ids]:
                del self.runs[run_id]
            for run_id in run_ids:
                path = self._file(run_id)
                if path is None:
                    continue
                run = self.runs.get(run_id)
                if run is None or run.path != path:
                    run = self.runs[run_id] = _Run(path)
                changed |= self._read(run)
        return changed

    @staticmethod
    def _read(run):
        try:
            with open(run.path, "rb") as f:
                f.seek(run.offset)
                data = f.read()
        except OSError:
            return False
        # tee is mid-line more often than not; the rest of that line comes next poll.
        end = data.rfind(b"\n") + 1
        run.offset += end
        changed = False
        for e in _events(data[:end].splitlines()):
            leg = run.legs.get(e["job"].strip())
            if leg is None:
                run.legs[e["job"].strip()] = [e["jobID"], e.get("jobResult")]
                changed = True
            elif e.get("jobResult") and not leg[1]:
                leg[1] = e["jobResult"]
                changed = True
        return changed

    def jobs(self, run_id):
        """{job id: {"legs_started": n, "legs_done": [conclusion, …]}} as of the last poll."""
        out = {}
        with self.lock:
            run = self.runs.get(run_id)
            for job_id, conclusion in (run.legs.values() if run else ()):
                job = out.setdefault(job_id, {"legs_started": 0, "legs_done": []})
                job["legs_started"] += 1
                if conclusion:
                    job["legs_done"].append(conclusion)
        return out

    def live(self):
        with self.lock:
            run_ids = list(self.runs)
        return {run_id: self.jobs(run_id) for run_id in run_ids}

    def started(self, run_id):
        """When act started on the run (UTC epoch seconds, from its newest file's name), or None."""
        path = self._file(run_id)
        if path is None:
            return None
        try:
            return int(datetime.strptime(path.name.split("-", 1)[0], "%Y%m%dT%H%M%SZ")
                       .replace(tzinfo=timezone.utc).timestamp())
        except ValueError:
            return None

    def slot(self, run_id):
        path = self._file(run_id)
        return path.name.split("-", 2)[1] if path else None

    def job_log(self, run_id, job):
        """A job's output so far, as the text ngit-ci later publishes; of a matrix job, the first leg still running."""
        path = self._file(run_id)
        if path is None:
            return None
        marker = f'"jobID":"{job}"'
        legs, ended = {}, set()
        try:
            with open(path, encoding="utf-8", errors="replace") as f:
                # A run's file reaches 14 MB; only this job's lines are worth decoding.
                for e in _events(line for line in f if marker in line):
                    if e["jobID"] != job:
                        continue
                    leg = e["job"].strip()
                    legs.setdefault(leg, []).append(e.get("msg", "").rstrip("\r\n"))
                    if e.get("jobResult"):
                        ended.add(leg)
        except OSError:
            return None
        if not legs:
            return None
        leg = next((name for name in legs if name not in ended), list(legs)[-1])
        return "\n".join(legs[leg])
