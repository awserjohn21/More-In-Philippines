# Deploy monitor

A read-only page on the mini PC (`serverlan`) that shows where a deploy stands,
and what ngit-ci is running for MoreInLaw - Online and Offline:
**http://serverlan.local:8787** (`#ci` jumps to the CI section; JSON for scripts at
`/api/state`, the same pushed live as Server-Sent Events at `/api/stream`).

The page is live: it holds `/api/stream` open and redraws on every change,
with no refresh. The CI section follows the relays as events arrive; the
deploy sources are checked every 10 seconds.

It reads top to bottom: one sentence saying what the auto deploy is doing,
then the servers and CI side by side (a row per server and per `main`, and
the runners), then the folded tables (the CI queue, recent deploys, recent
CI runs), anything that needs attention, and the finer facts; whichever
fold you open stays open. A sidebar jumps to each section (`#deploy`,
`#ci`, `#queue`, `#deploys`, `#runs`, `#attention`) and
shows each one's status; below it, Night mode switches between Auto (the
device's setting), Light and Dark, remembered per browser.

The deploy part shows:

- **The auto deploy pipeline**: `main`'s newest commit on gitworkshop, its
  ngit-ci result per job, and the step `autodeploy.service` is on: waiting for
  CI, then building, pushing, copying, and backup/migrate/roll. It also shows
  when the last check ran and when the next one is due.
- **An estimated finish time**: CI time left, plus the wait for the next timer
  check, plus the deploy. The timings are medians of the last five runs: CI
  times the monitor has seen, and deploy phase times from the journal. Until
  there are any, it uses 15 min for CI and about 25 min for a deploy.
- **The test server and production**: the commit and release label each runs,
  when it changed, who deployed it, health, and how far behind `main` or the
  test server it is.
- **Recent deploys**, with how long each took and the result (deployed,
  failed, stopped).
- **Warnings**:
  - CI is red, or CI never started (with the `ngit ci trigger` command to
    start it).
  - The auto deploy has stopped checking.
  - A deploy was stopped part-way.
  - A deploy is expected to end after the mini PC's usual 5:04 PM shutdown.
  - The auto deploy counts a commit as done although the test server runs
    something else (with the command that clears it).
  - A server is not answering.

The CI part shows:

- **`main` of Online and Offline**: the newest commit, its CI state (queued,
  running, passed, failed) and each job's result.
- **The two runners on serverlan** (`NGIT_CI_MAX_CONCURRENT_JOBS=2`): what each
  is running (repository, pull request title and author, or the branch
  pushed), a live elapsed time, and the expected finish from the median of
  that repository's last five green runs. ngit-ci does not publish which dind
  (`dind` or `dind-b`) a run uses, so runners are numbered in the order their
  runs started; a run keeps its number until it ends. Job results arrive all
  at once when a run ends, so a running run lists its jobs as pending.
- **The queue**, in the order runs were queued, with how long each has waited
  and when it should start and end. Runs of the coordinator's other
  repositories (More-In-Philippines, MoreInLaw-Download) show too: they hold
  the same runners.
- **Recent runs** of the last two days, filterable by repository, with the
  failed jobs.
- **Warnings**: the coordinator's heartbeat has stopped (serverlan or ngit-ci
  off), a `main` is red, a run is expected to end after the 5:04 PM shutdown,
  the relays are unreachable, more runs report running than there are
  runners.
- A pop-up when a `main`'s CI ends or the test server's version changes
  (a desktop notification too, where the browser allows one: it needs HTTPS
  or localhost, so not over plain `http://serverlan.local`).

## Where the facts come from

| What | Source |
|---|---|
| `main` and commit details | `git ls-remote`, plus a no-checkout clone kept in the `data` volume |
| CI result that gates the auto deploy | `ngit ci status --json` (ngit v3.0.5, checksum-pinned in the Dockerfile) |
| The CI section | the coordinator's signed events on the relays (Workflow Progress 39842, Workflow Result 9842, Job Result 9841, Advertisement 19843), followed live with `nak req --stream` (nak v0.20.7, checksum-pinned); PR titles (1618) and names (kind 0) looked up once each |
| Offline's `main` | `git ls-remote` |
| Who wrote a commit (deploys, servers, Online's push runs) | the commit's author in the no-checkout clone, so not for Offline, which has none; an npub shows as its kind 0 profile name once one is found |
| Auto deploy steps and timings | the host's journal for `autodeploy.service`, mounted read-only |
| What each server runs | the public `/backend/api/version` and `/backend/api/status` |
| When production changed | the monitor's own record (`/data/history.json`), from the first change it sees |
| Who deployed by hand (optional) | Google Cloud's audit log, below |

The container runs as an unprivileged user in the host's `systemd-journal`
group. It has a read-only root filesystem, no capabilities and no Docker
socket. It shows only the `==>` step lines, never the raw deploy logs.

## Run or update it

From this folder on the mini PC (a copy lives in `~/deploy-monitor`):

```bash
docker compose up -d --build
```

It restarts with the machine (`restart: unless-stopped`). History lives in
the `deploy-monitor_data` volume.

## Tests

```bash
python3 -m unittest discover -s tests -t .
```

The fixtures are a real `autodeploy.service` journal (2026-10-23 to
2026-10-30) and real `ngit ci status --json` output.

## Naming who deployed (off until a key is added)

Production is deployed from a maintainer's laptop, so the mini PC cannot see
who did it. Every maintainer deploy borrows `cd-deployer`, though, and Google
logs each borrow under the person's own account. With a read-only key, the
monitor names everyone who borrowed it shortly before a server's version
changed: 30 minutes for production, 90 for a by-hand test deploy.

1. In the Google Cloud console, create a service account `deploy-monitor` with
   the role **Private Logs Viewer** (`roles/logging.privateLogViewer`); the
   borrow records are data-access logs, which plain Logs Viewer cannot read.
   Create a JSON key for it.
2. On the mini PC, from `~/deploy-monitor`:
   ```bash
   cp ~/Downloads/<key>.json secrets/deploy-monitor.json
   sudo chown 10001:10001 secrets/deploy-monitor.json && sudo chmod 400 secrets/deploy-monitor.json
   docker compose restart
   ```
3. The page footer then says the audit log is on. Rotate the key like
   `test-deployer`'s.

This part has not run against the real audit log yet: the log filter
(`resource.labels.email_id`) is unconfirmed until a key exists. If the footer
shows an "audit log" error, that filter is the first suspect. If two
maintainers borrowed the account within the window, both are named.
