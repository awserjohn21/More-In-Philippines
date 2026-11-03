"""Reads `ngit ci status --json` into the few facts the page needs."""

from dataclasses import dataclass, field

# deploy-test.sh passes --require-ci-trust maintainer-directed, so a green run
# below that floor is never deployed.
REQUIRED_TRUST = "maintainer-directed"


@dataclass
class CiStatus:
    state: str
    jobs: list = field(default_factory=list)
    trusted: bool = False
    coordinator: str | None = None
    workflow: str | None = None

    @property
    def deployable(self):
        return self.state == "success" and self.trusted

    @property
    def failed_jobs(self):
        return [j["name"] for j in self.jobs if j["conclusion"] not in (None, "success", "skipped")]


def parse_ci(doc):
    try:
        ci = doc["ci"]
        runs = ci["runs"]
        state = ci["state"]
    except (KeyError, TypeError):
        return CiStatus("unknown")

    if state == "none" or not runs:
        return CiStatus("none")
    if state == "concluded":
        conclusion = ci.get("conclusion") or "unknown"
        state = "success" if conclusion == "success" else conclusion
    else:
        state = "running"

    latest = max(runs, key=lambda r: r.get("attempt_of") or 0)
    jobs = [{"name": j.get("job"), "conclusion": j.get("conclusion")} for j in latest.get("jobs", [])]
    return CiStatus(
        state=state,
        jobs=jobs,
        trusted=all(r.get("classification") == REQUIRED_TRUST for r in runs),
        coordinator=latest.get("coordinator"),
        workflow=latest.get("workflow"),
    )
