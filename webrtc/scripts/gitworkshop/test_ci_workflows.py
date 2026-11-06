"""Tests that gitworkshop's CI (.ngit/act/workflows/ci.yml) runs the same checks
as GitHub's (.github/workflows/ci.yaml).

The two files differ only where ngit-ci forces it (GITWORKSHOP_MIGRATION.md,
AD.2): no `services:`, no secrets, no `.git` in the checkout, jobs one at a
time inside the coordinator's caps, and no folder mounts. A command added to
one file and not the other is the drift this catches. Offline apart from
`docker compose config`, which reads files only.
Run (git ignores no __pycache__ here, hence the variable):
    PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover webrtc/scripts/gitworkshop
"""

import base64
import json
import os
import re
import subprocess
import time
import unittest
from pathlib import Path

import yaml

REPO = Path(__file__).resolve().parents[3]
WEBRTC = REPO / "webrtc"
GITHUB = REPO / ".github/workflows/ci.yaml"
NGIT = REPO / ".ngit/act/workflows/ci.yml"
OVERRIDE = "ci/ngit/docker-compose.ngit.yaml"

JOBS = ["build-backend", "integration-tests", "migrations", "code-quality", "frontend"]
# changes needs .git; the other three are CD, which runs by hand after the move (AD.1).
GITHUB_ONLY_JOBS = {"changes", "merged-pr", "deploy", "chunk-sync"}
COMMAND_WORDS = {"npm", "cargo", "rustup", "python3", "bash"}
DRIFT_TEST = "python3 -B webrtc/scripts/gitworkshop/test_ci_workflows.py"
# Repairs a corrupt restored cache and never fails, so it is not a check.
REPAIR_SCRIPT = "discard-corrupt-target.sh"
# A step only GitHub's changes job can switch on. ngit-ci has no changes job and always runs
# the full Jest, which already includes this step's test, so mirroring it would run it twice.
GITHUB_SCOPED_STEP = "needs.changes.outputs.version_only == 'true'"


def load(path):
    return yaml.safe_load(path.read_text())


def logical_lines(script):
    out, pending = [], ""
    for line in script.splitlines():
        line = line.strip()
        if line.endswith("\\"):
            pending += line[:-1].strip() + " "
            continue
        out.append((pending + line).strip())
        pending = ""
    return out


def normalize(line):
    words = line.split()
    # Its arguments differ by design: ngit-ci has no base sha to pass.
    if line.startswith("bash webrtc/scripts/"):
        return " ".join(words[:2])
    return " ".join(words)


def is_check(line):
    return (
        line.split(" ", 1)[0] in COMMAND_WORDS
        or "docker compose up" in line
        or "docker compose down" in line
    ) and line != DRIFT_TEST and not is_repair(line)


def is_repair(line):
    words = line.split()
    return len(words) > 1 and words[0] == "bash" and words[1].endswith("/" + REPAIR_SCRIPT)


def commands(workflow, job):
    """(command, working directory, may fail, SQLX_OFFLINE) for each check a job runs."""
    spec = workflow["jobs"][job]
    default_wd = spec.get("defaults", {}).get("run", {}).get("working-directory")
    out = []
    for step in spec.get("steps", []):
        if step.get("if") == GITHUB_SCOPED_STEP:
            continue
        for line in logical_lines(step.get("run", "")):
            line = normalize(line)
            if is_check(line):
                out.append((
                    line,
                    step.get("working-directory", default_wd),
                    bool(step.get("continue-on-error", False)),
                    (step.get("env") or {}).get("SQLX_OFFLINE"),
                ))
    return out


def step_named(workflow, job, name):
    steps = [s for s in workflow["jobs"][job]["steps"] if s.get("name") == name]
    assert len(steps) == 1, f"{job} has {len(steps)} steps named {name!r}"
    return steps[0]


def steps_using(workflow, job, action):
    return [s for s in workflow["jobs"][job]["steps"] if s.get("uses", "").startswith(action + "@")]


class BothWorkflowsRunTheSameChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.gh = load(GITHUB)
        cls.ng = load(NGIT)

    def test_the_same_five_jobs(self):
        self.assertEqual(set(self.gh["jobs"]) - GITHUB_ONLY_JOBS, set(JOBS))
        self.assertEqual(list(self.ng["jobs"]), JOBS)

    def test_every_job_runs_the_same_commands(self):
        for job in JOBS:
            with self.subTest(job=job):
                gh = commands(self.gh, job)
                # build-backend's one check is an action, compared by its own test.
                self.assertTrue(gh or job == "build-backend", f"no checks found in GitHub's {job}")
                self.assertEqual(commands(self.ng, job), gh)

    def test_the_same_25_collections_as_on_disk(self):
        on_disk = sorted(p.name for p in (WEBRTC / "postman/collections").glob("*.json"))
        made_up = sorted(p.name for p in (WEBRTC / "ci/ngit/postman/collections").glob("*.json"))
        gh = self.gh["jobs"]["integration-tests"]["strategy"]["matrix"]["collection"]
        ng = self.ng["jobs"]["integration-tests"]["strategy"]["matrix"]["collection"]
        self.assertEqual(len(gh), 25)
        self.assertEqual(ng, gh)
        self.assertEqual(sorted(gh), on_disk)
        self.assertEqual(made_up, on_disk)

    def test_each_collection_gets_the_same_pacing_and_profiles(self):
        name = "Run integration tests (${{ matrix.collection }})"
        gh = step_named(self.gh, "integration-tests", name)["env"]
        ng = step_named(self.ng, "integration-tests", name)["env"]
        for key in ("COLLECTION_FILE", "NEWMAN_DELAY_MS", "COMPOSE_PROFILES"):
            with self.subTest(key=key):
                self.assertEqual(ng.get(key), gh[key])

    def test_the_backend_image_is_built_the_same_way(self):
        gh = steps_using(self.gh, "build-backend", "docker/build-push-action")
        ng = steps_using(self.ng, "build-backend", "docker/build-push-action")
        self.assertEqual(len(gh), 1)
        self.assertEqual([(s["uses"], s["with"]) for s in ng], [(gh[0]["uses"], gh[0]["with"])])

    def test_the_same_image_tag_and_rustc_stack(self):
        for key in ("BACKEND_IMAGE", "RUST_MIN_STACK"):
            with self.subTest(key=key):
                self.assertEqual(self.ng["env"][key], self.gh["env"][key])

    def test_the_same_sqlx_cli_cache_key(self):
        name = "Cache sqlx-cli binary"
        self.assertEqual(
            step_named(self.ng, "code-quality", name)["with"]["key"],
            step_named(self.gh, "code-quality", name)["with"]["key"],
        )

    def test_the_same_node_version(self):
        for wf in (self.gh, self.ng):
            (node,) = steps_using(wf, "frontend", "actions/setup-node")
            self.assertEqual(node["with"]["node-version-file"], "webrtc/.nvmrc")


class NgitUsesOnlyWhatTheCoordinatorAllows(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = NGIT.read_text()
        cls.ng = load(NGIT)
        cls.gh = load(GITHUB)

    def test_no_services_containers_environments_or_self_hosted_runners(self):
        for job, spec in self.ng["jobs"].items():
            with self.subTest(job=job):
                self.assertFalse({"services", "container", "environment"} & set(spec))
                self.assertEqual(spec["runs-on"], "ubuntu-24.04")
                for step in spec["steps"]:
                    self.assertFalse(step.get("uses", "").startswith("docker://"))

    # A stranger's pull request gets no secrets, so a run must not need any.
    def test_no_secrets_or_repository_variables(self):
        self.assertNotIn("secrets.", self.text)
        self.assertNotIn("vars.", self.text)

    def test_the_drift_test_runs_first(self):
        first = self.ng["jobs"][JOBS[0]]["steps"]
        runs = [s.get("run", "") for s in first[:4]]
        self.assertTrue(any(DRIFT_TEST in r for r in runs), runs)

    # One job at a time: the run shares dind's 6 CPUs and 12 GB, and a failed
    # job must not hide the next one's result.
    def test_jobs_run_one_after_another(self):
        for before, job in zip(JOBS, JOBS[1:]):
            with self.subTest(job=job):
                spec = self.ng["jobs"][job]
                self.assertEqual(spec["needs"], before)
                self.assertIn("!cancelled()", spec["if"])
        self.assertIn("needs.build-backend.result == 'success'", self.ng["jobs"]["integration-tests"]["if"])
        self.assertNotIn("needs", self.ng["jobs"][JOBS[0]])

    def test_at_most_four_collections_at_once(self):
        strategy = self.ng["jobs"]["integration-tests"]["strategy"]
        self.assertFalse(strategy["fail-fast"])
        self.assertLessEqual(strategy["max-parallel"], 4)

    def test_cargo_gets_the_six_cpus_dind_has(self):
        self.assertEqual(self.ng["env"]["CARGO_BUILD_JOBS"], "6")

    # buildx's usual builder is a privileged container, which the guard refuses.
    def test_the_image_builds_on_dockers_own_builder(self):
        (buildx,) = steps_using(self.ng, "build-backend", "docker/setup-buildx-action")
        self.assertEqual(buildx["with"], {"driver": "docker"})

    # act gives actions no ACTIONS_RUNTIME_TOKEN, and without one the build skips
    # its type=gha cache (2026-10-21). BuildKit reads the token's claims and
    # never its signature; act's cache server checks no token at all, so a
    # fixed unsigned one grants nothing. go-actions-cache refuses a token
    # missing ac, nbf or exp, all with misleading messages.
    def test_the_image_build_gets_a_token_buildkit_accepts(self):
        (build,) = steps_using(self.ng, "build-backend", "docker/build-push-action")
        token = build["env"]["ACTIONS_RUNTIME_TOKEN"]
        header, claims, _ = token.split(".")
        decode = lambda part: json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
        self.assertEqual(decode(header)["alg"], "none")
        claims = decode(claims)
        self.assertEqual(json.loads(claims["ac"]), [{"Scope": "refs/heads/main", "Permission": 3}])
        self.assertLess(claims["nbf"], time.time())
        self.assertGreater(claims["exp"], time.time() + 10 * 365 * 24 * 3600)
        (gh_build,) = steps_using(self.gh, "build-backend", "docker/build-push-action")
        self.assertNotIn("env", gh_build)

    # v4 is what ngit-ci documents against act's cache server, and a
    # coordinator with its cache off must still build, only cold.
    def test_caches_are_v4_and_may_fail(self):
        for job, spec in self.ng["jobs"].items():
            for step in spec["steps"]:
                uses = step.get("uses", "")
                with self.subTest(job=job, uses=uses):
                    self.assertFalse(uses.startswith("Swatinem/"))
                    if uses.startswith("actions/cache"):
                        self.assertIn(uses, {"actions/cache@v4", "actions/cache/restore@v4",
                                             "actions/cache/save@v4"})
                        self.assertTrue(step.get("continue-on-error"))

    # 2026-11-06: on a slow office line each Rust job spent 10-26 minutes downloading
    # two toolchains (stable, then the pinned one) and one run hit the 60-minute timeout.
    # Saved right after the download: a timed-out job runs no post step, so a
    # plain actions/cache would never save on the slow days this is for.
    def test_rust_toolchains_come_from_the_cache_when_saved(self):
        last_install = {"code-quality": "Install pinned Rust toolchain + components",
                        "frontend": "Install wasm-pack"}
        for job, last in last_install.items():
            with self.subTest(job=job):
                steps = self.ng["jobs"][job]["steps"]
                names = [s.get("name") for s in steps]
                restore = step_named(self.ng, job, "Restore Rust toolchain")
                save = step_named(self.ng, job, "Save Rust toolchain")
                self.assertEqual(restore["uses"], "actions/cache/restore@v4")
                self.assertEqual(save["uses"], "actions/cache/save@v4")
                for step in (restore, save):
                    self.assertTrue(step.get("continue-on-error"))
                    self.assertIn("~/.rustup", step["with"]["path"].split())
                    self.assertIn("~/.cargo/bin", step["with"]["path"].split())
                self.assertEqual(save["with"]["key"], restore["with"]["key"])
                self.assertEqual(save["if"], f"steps.{restore['id']}.outputs.cache-hit != 'true'")
                self.assertLess(names.index("Restore Rust toolchain"), names.index("Install rustup"))
                self.assertEqual(names.index("Save Rust toolchain"), names.index(last) + 1)
                install = step_named(self.ng, job, "Install rustup")["run"]
                self.assertTrue(install.startswith("command -v rustup"), install)

    def test_wasm_pack_is_not_reinstalled_over_a_cached_one(self):
        run = step_named(self.ng, "frontend", "Install wasm-pack")["run"]
        self.assertTrue(run.startswith("command -v wasm-pack"), run)

    # Each run is checked out under a new /data/work/<run-id>, and a restored
    # target directory keeps absolute paths into wherever it was built.
    def test_cached_rust_targets_sit_outside_the_checkout(self):
        for job in ("code-quality", "frontend"):
            with self.subTest(job=job):
                target = self.ng["jobs"][job]["env"]["CARGO_TARGET_DIR"]
                self.assertTrue(target.startswith("/root/"), target)
                paths = [s["with"]["path"] for s in steps_using(self.ng, job, "actions/cache")]
                self.assertTrue(any(target in p.split() for p in paths), paths)

    # 2026-10-27: a saved target went corrupt (rustc E0786) and failed every
    # later run. A failed step fails the job however a later one retries, so
    # the repair builds once before the real build, with the same command so
    # the unit tests reuse what it compiled.
    def test_code_quality_discards_a_corrupt_restored_target(self):
        steps = self.ng["jobs"]["code-quality"]["steps"]
        names = [s.get("name") for s in steps]
        repairs = [i for i, s in enumerate(steps) if any(is_repair(l) for l in logical_lines(s.get("run", "")))]
        self.assertEqual(repairs, [names.index("Cache cargo registry + target") + 1])
        repair = steps[repairs[0]]
        (line,) = logical_lines(repair["run"])
        command = " ".join(line.split()[2:])
        self.assertIn(command, logical_lines(step_named(self.ng, "code-quality", "Unit tests")["run"]))
        self.assertEqual(repair.get("env", {}).get("SQLX_OFFLINE"), "true")
        self.assertNotIn("continue-on-error", repair)
        self.assertTrue((WEBRTC / "scripts/gitworkshop" / REPAIR_SCRIPT).is_file())

    # A job's checkout has no .git; only the migrations job makes one.
    def test_only_the_migrations_job_runs_git(self):
        for job in JOBS:
            if job == "migrations":
                continue
            for step in self.ng["jobs"][job]["steps"]:
                for line in logical_lines(step.get("run", "")):
                    with self.subTest(job=job, line=line):
                        self.assertFalse(line.startswith("git ") or " git " in line)

    def test_the_integration_legs_use_the_compose_override(self):
        spec = self.ng["jobs"]["integration-tests"]
        self.assertEqual(spec["env"]["COMPOSE_FILE"], f"docker-compose.yaml:{OVERRIDE}")

    # dind has 12 GB and nothing else prunes it; --rmi all would also remove
    # the backend image the other legs are still running.
    def test_teardown_removes_the_legs_own_images(self):
        run = step_named(self.ng, "integration-tests", "Tear down this leg's Compose stack")["run"]
        removals = [l for l in logical_lines(run) if l.startswith("docker image rm ")]
        self.assertEqual(len(removals), 1, run)
        # Read as text: PyYAML cannot load the override's !reset tags.
        images = re.findall(r"^\s+image: ([\w.-]+):\$\{COMPOSE_PROJECT_NAME",
                            (WEBRTC / OVERRIDE).read_text(), re.M)
        self.assertEqual(len(images), 2)
        for image in images:
            with self.subTest(image=image):
                self.assertIn(f'"{image}:$COMPOSE_PROJECT_NAME"', removals[0])
        self.assertNotIn("--rmi", run)


class TheComposeOverrideMountsNoFolders(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        env = {k: v for k, v in os.environ.items() if not k.startswith("COMPOSE_")}
        out = subprocess.run(
            ["docker", "compose", "-f", "docker-compose.yaml", "-f", OVERRIDE,
             "--profile", "paywall", "config", "--format", "json"],
            cwd=WEBRTC, env=env, capture_output=True, text=True, check=True,
        ).stdout
        cls.config = json.loads(out)["services"]
        cls.base = load(WEBRTC / "docker-compose.yaml")["services"]

    def test_the_guard_would_accept_every_service(self):
        for name, service in self.config.items():
            with self.subTest(service=name):
                binds = [v for v in service.get("volumes", []) if v.get("type") == "bind"]
                self.assertEqual(binds, [])

    def test_every_mounted_file_is_built_in_instead(self):
        for name, service in self.base.items():
            for volume in service.get("volumes", []):
                source, target = volume.split(":")[:2]
                if source == "./reports":
                    continue
                with self.subTest(service=name, target=target):
                    self.assertIn(f" {target}\n", self.config[name]["build"]["dockerfile_inline"])

    # Tagged as the base image, a build would replace postgres:16 in dind, and
    # check-migrations.sh's own Postgres would then load the fixture at start.
    def test_no_build_replaces_a_stock_image(self):
        for name in ("test-db", "newman"):
            with self.subTest(service=name):
                self.assertNotEqual(self.config[name]["image"], self.base[name]["image"])


if __name__ == "__main__":
    unittest.main()
