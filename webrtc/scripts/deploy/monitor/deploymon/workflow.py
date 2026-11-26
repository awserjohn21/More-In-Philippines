"""Reads which CI jobs wait for which from the workflow files, so the CI tab can draw the
run as a graph. A job the file does not name, or a file this reader cannot follow, just
gets no arrows; nothing else depends on it."""

import re

JOB = re.compile(r"^  ([A-Za-z0-9_-]+):\s*(?:#.*)?$")
FIELD = re.compile(r"^    (needs|name):\s*(.*?)\s*(?:#.*)?$")
ITEM = re.compile(r"^      -\s*([A-Za-z0-9_-]+)\s*$")


def _names(value):
    value = value.strip().strip("[]")
    return [v.strip().strip("'\"") for v in value.split(",") if v.strip()]


# Only the shapes workflow files use for these two keys; a full YAML parser
# would be a new dependency in an image that has none.
def parse_jobs(text):
    jobs, in_jobs, job, listing = {}, False, None, False
    for line in text.splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        if not line.startswith(" "):
            in_jobs = line.rstrip().startswith("jobs:")
            job = None
            continue
        if not in_jobs:
            continue
        m = JOB.match(line)
        if m:
            job, listing = m.group(1), False
            jobs[job] = {"name": None, "needs": []}
            continue
        if job is None:
            continue
        f = FIELD.match(line)
        if f:
            key, value = f.groups()
            listing = key == "needs" and value == ""
            if key == "needs" and value:
                jobs[job]["needs"] = _names(value)
            elif key == "name" and value:
                jobs[job]["name"] = value.strip("'\"")
            continue
        item = ITEM.match(line) if listing else None
        if item:
            jobs[job]["needs"].append(item.group(1))
        elif not line.startswith("      "):
            listing = False
    return jobs


def needs_for(jobs, run_jobs):
    """Each of the run's jobs mapped to the run's jobs it waits for, under the run's own names."""
    by_id = {jid: (j["name"] or jid) for jid, j in jobs.items()}
    present = set(run_jobs)
    out = {}
    for name in run_jobs:
        jid = next((k for k, v in by_id.items() if v == name or k == name), None)
        # A run may report its jobs by id (Offline's "budgets") or by name; answer in the run's own form.
        deps = [d if d in present else by_id[d] for d in (jobs[jid]["needs"] if jid else []) if d in by_id]
        out[name] = [d for d in deps if d in present]
    return out

def run_list(state):
    return [*(s["run"] for s in state.get("runners", []) if s.get("run")), *state.get("queue", []),
            *state.get("recent", [])]


def workflow_key(run):
    if run.get("jobs") and run.get("workflow") and run.get("commit"):
        return (run.get("repo"), run["commit"], run["workflow"])
    return None


def not_started(jobs, run):
    """The workflow's jobs the run has not reported: ngit-ci lists a job only once it starts."""
    seen = {j["name"] for j in run["jobs"]}
    by_id = any(n in jobs for n in seen)
    state = "pending" if run.get("state") in ("queued", "running") else "not-run"
    return [{"name": jid if by_id else (j["name"] or jid), "legs_done": 0, "legs_total": None, "state": state}
            for jid, j in jobs.items() if jid not in seen and (j["name"] or jid) not in seen]


def add_needs(state, workflows):
    """A run whose workflow is not loaded yet keeps no needs, so its jobs share one box until it is."""
    for r in run_list(state):
        jobs = workflows.get(workflow_key(r))
        if jobs:
            r["jobs"] = r["jobs"] + not_started(jobs, r)
            r["jobs_total"] = len(r["jobs"])
            r["needs"] = needs_for(jobs, [j["name"] for j in r["jobs"]])
    return state
