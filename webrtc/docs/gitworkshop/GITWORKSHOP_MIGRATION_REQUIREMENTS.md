# GitHub → gitworkshop migration: requirements and what is done

Scope: **moving MIL - Online's day-to-day development to a team repository on
gitworkshop.dev**, the same move MIL - Offline is preparing. GitHub
(`main-dev-gh/MIL-Online`) stays the main repository until migration day. The
steps are in [GITWORKSHOP_MIGRATION.md](GITWORKSHOP_MIGRATION.md), and the dated
log is in [GITWORKSHOP_STATE.md](GITWORKSHOP_STATE.md).

**Who this is for:** whoever runs the migration, to see at a glance what is
decided, what is left, and how they would know each part is finished.

Last updated **2026-10-20**: **not migrated, not started.** GitHub is the main
repository. **On migration day no history moves:** the team repository and a
new GitHub repository each get one identical commit of `main`'s files,
authored as More In Law's team npub, and `main-dev-gh/MIL-Online` is
archived as the private backup (GD.2, GD.5,
[One commit, no history](GITWORKSHOP_MIGRATION.md#one-commit-no-history)),
the same decision as MIL - Offline's that day. **After migration day CI
and CD run on gitworkshop, and the new GitHub repository is a mirror only,
where nothing runs** (the user, 2026-10-16; GD.5). Every row of MIL - Offline's
checklist was checked against this repository on 2026-10-14 (TODO C1), and
the user reviewed the list the same day.

Tool facts (what gitworkshop, ngit, ngit-ci and Blossom can and cannot do) do
not depend on the repository. They were checked for MIL - Offline, in
`MIL-Offline/mil-offline/docs/gitworkshop/GITWORKSHOP_MIGRATION.md`
Part A, and are referenced here as "VD" rather than checked again.

| | Meaning |
|---|---|
| **DECIDED** | Settled by a recorded choice |
| **DROPPED** | Tried or planned, then given up by a recorded choice |
| **DECIDE** | Waiting on a person's choice. The row gives a recommendation |
| **ANSWERED** | Answered from the sources named, not tried live |
| **TODO** | Not done |
| **DONE** | Done, and its check has been run for real |
| **REHEARSED** | Done for real on a test repository, not yet on the real one |
| **N/A** | MIL - Offline needs it; MIL - Online does not, for the reason given |

---

## What moves, measured 2026-10-14

| | GitHub `main-dev-gh/MIL-Online` | Nostr today |
|---|---|---|
| Code | `main`: 2,130 commits; 2,156 on all branches; 388 MiB packed | nothing |
| Branches, tags | 35 remote branches (`main`, 9 personal `*-dev`, 25 feature/fix/deploy branches); 4 tags: `v0.9.0`, `guide`, `mls-chat-interop-v1`, `-v2` | — |
| LFS | none (`git lfs ls-files` is empty) | — |
| Large files in history | `webrtc/db/dump.sql`: **149 versions, 4.6 GB, real users' data**. Seven shared-database backups (`shared_auto_db_backup_*.dump`, 27–31 MB each; five still at `HEAD`, four at the root and one in `db_backups/`). `dump.sql.new` / `.clean` / `.bak` (19 MB each). `GeoLite2-Country.mmdb` (9 MB). Face-api models (4 MB shards). Two `.mp3` files under `letter_backend/` (2024-09 to 2025-02) | — |
| Secrets in history | See Q.7. **A live cloud credential**, an old database password, a TLS private key, test-persona Nostr keys | — |
| Commit authors | 26 distinct emails, personal Gmail and a student address among them | — |
| Issues, pull requests | 248, 114 (all states) | no importer exists; they stay on GitHub |
| Visibility | private | public, permanently |
| CI/CD | GitHub Actions on self-hosted runners: `ci.yaml`, `deploy-production.yaml`, `release.yaml`, `rollback.yaml`, all four signing in to Google Cloud through Workload Identity Federation | — |
| Tools on dev3's laptop | — | ngit 3.0.3, nak 0.20.7; no `age` |

---

## 1. Questions

| # | Question | Answer | Status |
|---|---|---|---|
| Q.1 | Can we migrate from GitHub? | Code, branches and tags, yes; issues, pull requests, labels and the board, no. VD A.1 | **ANSWERED** (VD) |
| Q.2 | What does gitworkshop lack? | Branch protection, required reviews, LFS, boards, webhooks, schedules and more. VD A.2. LFS does not affect MIL - Online (none used); the push size does (Q.6) | **ANSWERED** (VD) |
| Q.3 | Can CI run on Nostr instead? | Yes, ngit-ci, self-hosted. VD A.4 and `NGIT_CI.md`. MIL - Online's jobs are AD.2. ngit-ci runs every pull request from anyone; secrets reach a run only when a confirmed maintainer authored its trigger (a push, or their own pull request), on any branch (ngit-ci's configure docs, read 2026-10-20, correcting "empty secrets" written earlier). CD stays off it for now (AD.1, AD.3) | **ANSWERED** (VD) |
| Q.4 | Can files be encrypted before they go to Blossom? | Yes, with `age` before upload; confidential material stays off Blossom altogether. VD A.5 | **ANSWERED** (VD) |
| Q.5 | Can the history be published as it is? | No: `dump.sql`'s 149 versions and the backups hold real users' data, and Q.7's secrets are in it. GD.2. Since 2026-10-15 no history is published at all; `main`'s own files still hold the dumps (AD.5, AD.6) | **ANSWERED** |
| Q.6 | Will a 388 MiB push be accepted by the grasp servers? | Unknown. VD proved 179 MiB (its GP.3). GD.2 will shrink it a lot; measure after. 2026-10-15: a one-commit `HEAD` snapshot without dumps (17.3 MiB pack) was accepted on the default grasp servers (test repo `autodrafter-test`, see state log). Since 2026-10-15 (GD.2) only one commit is pushed, so the 388 MiB history is never pushed; what is left is pushing the real single commit to the team repository's grasp servers (GP.3) | **ANSWERED** for one commit (test repository); the real push is GP.3 |
| Q.7 | Which secrets are in history? | Scanned 2026-10-14, every version of every file under 2 MB except dumps and binaries, for Nostr private keys, GitHub/Slack/Google tokens, AWS key ids and private-key blocks Found: **(a)** a cloud credential in an old setup guide, **still live**; **(b)** an old database password, since changed; **(c)** a TLS private key; **(d)** seven Nostr private keys: four test personas in `docs/nostr/NOSTR_INTEGRATIONS.md` (still at `HEAD`), two in deleted test utilities, one a deliberate bad-input test vector. Where each one is (files, dates, commits) is recorded only in the gitignored state log (`GITWORKSHOP_STATE.md`, 2026-10-14). Not scanned: generic passwords and tokens without a recognisable format | **ANSWERED** (pattern scan only) |

## 2. Decisions

| # | Decision | Why it matters | Recommended | Status |
|---|---|---|---|---|
| GD.1 | gitworkshop is the development environment; GitHub stays the main repository until migration day | Fixes where merges happen | Same as VD's GD.1 | **DECIDED** by the user, 2026-10-20, copying VD's GD.1 (revised 2026-10-12 and 2026-10-15): GitHub stays the main repository and takes every merge until migration day; from migration day merges happen on gitworkshop, with the Merge button on the pull request's page, and GitHub is a mirror only (GD.5) |
| GD.2 | **What history is published** | Personal data and secrets, published permanently, cannot be taken back | — | **DECIDED** by the user, 2026-10-15 (the same as MIL - Offline's GD.2 that day): **no history.** On migration day the team repository and a new GitHub repository each start from the same single parentless commit holding `main`'s files, authored and committed as More In Law's team npub (`npub10s66…hw08v`), dated `+0000`. Only `main` moves. `main-dev-gh/MIL-Online` is archived as the private backup, never deleted. `main`'s files must be clean first (AD.5, AD.6, AD.7); names of people and machines in the files are a separate task (TODO C15). Rejected: a `git filter-repo` rewrite (every one of 2,156 commits would have to be proven clean, and authors still need hiding); squashing the old repository (GitHub keeps `refs/pull/<n>/head` for all 114 pull requests, which no push removes) ([One commit, no history](GITWORKSHOP_MIGRATION.md#one-commit-no-history)) |
| GD.3 | A new team repository, and its identifier | | Follow VD's GD.3, GD.5 | **DECIDED** by the user, 2026-10-20: the team repository is `More-In-Law---Online` ("More In Law - Online"), announced by the team account on 2026-10-12; maintainers the team account and `npub1esv6…`, the four grasp servers of GD.4. It holds one placeholder commit (`12738c70`, "Initial commit", `README.md` only, checked 2026-10-20). On migration day the single commit replaces it with one forced push by the lead (Migration-day list, item 5) |
| GD.4 | Whose key leads the repository, and which grasp servers | | Same as VD's GD.6, GD.7 | **DECIDED** by the user, 2026-10-20, copying VD's GD.6 and GD.7: the team account (`npub10s66…`) leads, teammate-c (`npub1esv6…`) is a maintainer; grasp servers `relay.ngit.dev`, `gitnostr.com`, `git.shakespeare.diy`, `ngit.danconwaydev.com`. Already so in `More-In-Law---Online`'s announcement (checked 2026-10-20) |
| GD.5 | **What GitHub is for after migration day** | Decides where CI, CD, releases and rollbacks run (AD.1–AD.3) | — | **DECIDED** by the user, 2026-10-16: **a mirror only.** CI and CD run on gitworkshop; nothing runs on the **new** GitHub repository (GD.2), whose Actions are turned off. It receives gitworkshop's `main` as **the same commits**: same ids, authors still npubs, nothing rewritten, pushed only as a fast-forward. Rejected: VD's `scripts/to-github.sh` rewrite to real names (no use once nothing runs on GitHub, and it changes every commit id). The new repository's account and name will be provided (TODO C14) |
| GD.6 | The branch convention (`main` here, `main-dev` in VD) | | Decide together with VD's GD.11 | **DECIDE**, together with VD's GD.11, which is open too (its proposal: `pr/<topic>` for all work). The user, 2026-10-20: leave open |
| GD.7 | The migration day, and who announces the freeze | | Decide together with VD's GD.12 | **DECIDE**, together with VD's GD.12, which is open too (its proposal: a quiet day, announced the day before). The user, 2026-10-20: leave open |
| GD.8 | Whether `GeoLite2-Country.mmdb` may be published | MaxMind's licence terms; not checked | Check the licence before GD.2 | **DECIDED** by the user, 2026-10-20: **not published.** MaxMind's GeoLite EULA (updated 2026-02-12) §6.1 forbids disclosing it without MaxMind's prior written consent; §6.3 wants old versions destroyed within 30 days. The file is unused, checked 2026-10-20 on `teammate-c-dev` (which holds `main`): no backend, frontend or script file names it; `Cargo.lock` has no MaxMind or GeoIP crate; no Rust code reads it (the only `data/` path, `storage.rs`'s `./data/blob-store`, is another folder); no Dockerfile, compose file, workflow or deploy script copies `src-rust/data/`, so it is not in the deployed image; it is alone in `src-rust/data/`. History: `c1e9fb3f` (2026-02-16) added an IP-to-country lookup reading it; `4f559032` (2026-02-18) removed that lookup for the browser's geolocation and, in the same commit, added the file to git; `89d9191b` (2026-07-20) removed the leftover `maxminddb` crate as unused. Deleting it breaks nothing. Until migration day `to-gitworkshop.sh` leaves it out and the guard refuses any `.mmdb`; on migration day it is deleted from `main` (item 1). It reached `autodrafter-test` (2026-10-15 snapshot and `df1202d4`) before this; `main` there was overwritten without it 2026-10-20 |
| GD.9 | What may go to Blossom | VD needed Blossom for its LFS files | Nothing: MIL - Online has no LFS, every file can stay in git | **DECIDED** by the user, 2026-10-20: nothing goes to Blossom. MIL - Online has no LFS files and every file stays in git. C12 (GeoLite2's licence) may revisit it for that one file |
| GD.10 | Nostr CI, and on which host | VD runs ngit-ci on `serverlan` | Decide with AD.2; MIL - Online's CI needs Docker, Postgres and a Rust build | **DECIDED** by the user, 2026-10-20: **MIL - Offline's coordinator on `serverlan`** (VD's `NGIT_CI.md`), with MIL - Online's team repository and `autodrafter-test` added to its `NGIT_CI_REPOS`, and every pull request run automatically once a maintainer sends the standing request. **Jobs get Docker, for anyone, MIL - Offline's included,** behind a guard in front of Docker itself: an authorization plugin (`opa-docker-authz`) in `dind` that refuses privileged containers, folder mounts from the host, the host's network, processes or users, added capabilities, devices, changed security options, plugin installs and unsafe build options. `act-guard.sh` also wipes every image, container and volume after each run, so no run can leave a planted image for the next. Switched on only after `probe-isolation.sh`, extended with those escape attempts, has every one refused, first on a scratch copy of the coordinator. Rejected: Docker for maintainers' runs only; a second coordinator for MIL - Online. What the guard cannot stop: a kernel flaw, and misuse within the caps (mining, traffic from our address). Not built. That CI runs on Nostr was decided 2026-10-16 (GD.5) |
| GD.11 | What the guard requires on a push to gitworkshop | VD built one (its GD.14, `c9dfb801`) | Reuse VD's guard, with GD.2's paths added to what it refuses | **DECIDED** by the user, 2026-10-20, copying VD's GD.14: every commit and annotated tag a push to gitworkshop adds is `<npub> <npub>` as author and committer, with no authors file. **Identity check built 2026-10-20** in `hooks/pre-push`, after the GitHub-history check and before the real-data one: it reads every commit the push adds (not already in this remote's tracking refs) and each pushed annotated tag's header, and lists each one that fails; 31 tests in `tests/pre-push.test.sh`, a fetched-then-merged pull request included. Still open: who holds the real files the hook compares against once clones no longer have them (Migration-day list, item 1, keeps a private copy) |
| GD.12 | **How commit authors appear.** History carries 26 author emails, personal ones included | Published permanently | Since GD.2 (2026-10-15) none of the 26 is published: the single commit is the team npub's. New commits on gitworkshop carry each developer's npub (VD's GP.5). Since 2026-10-16 the mirror copies commits unchanged (GD.5), so the GitHub mirror shows the same npubs and no authors file is needed | **DECIDED** 2026-10-16 with GD.5 |
| GD.13 | Which branches and tags move | 35 branches, many stale | — | **DECIDED** 2026-10-15 with GD.2: `main` alone. Other branches and the four tags stay on the archived repository; unfinished work comes back as `pr/*` branches (VD 3.1, step 5) |

## 3. MIL-Online-specific work

| # | Requirement | Done when | Status |
|---|---|---|---|
| AD.1 | **Deploys still work after the move.** Since 2026-10-16 CD runs on gitworkshop, not GitHub (GD.5). Today `ci.yaml`'s deploy signs in to Google Cloud through Workload Identity Federation that trusts only GitHub jobs on `main` (`GCP_WIF_PROVIDER`), so a deploy started from gitworkshop needs another way in. ngit-ci does pass secrets to a confirmed maintainer's own runs (Q.3), but a deploy job there would keep a long-lived Google key on the machine that runs strangers' pull requests, ngit-ci does not limit secrets to `main`, and `serverlan` misses merges made while it is off overnight | A merge on gitworkshop's `main` reaches the test server, with nothing run on GitHub | **DECIDED** by the user, 2026-10-20: **manual for now, automatic later** (this is for testing). A maintainer runs `webrtc/scripts/deploy/deploy-test.sh <sha>` from their own machine. It refuses a commit that is not on gitworkshop's `main` or whose ngit-ci result is not green (`ngit ci status --require-ci-trust maintainer-directed`), builds the four images on that machine, pushes them, and runs `deploy-roll.sh` and the chunk upload, the steps of `ci.yaml`'s `deploy` and `chunk-sync`. **Open:** how maintainers sign in to Google Cloud, impersonating `cd-deployer` (recommended: no stored key, Google's logs name the person) or roles on their own accounts. Rejected for now: a deploy job on ngit-ci (above); a watcher on a Google Cloud VM, the recommended shape for the automatic version. Not built |
| AD.2 | **CI runs on gitworkshop pull requests.** Today: five jobs plus CD, self-hosted | A pull request on the team repository gets the same checks on ngit-ci (GD.10); not through the GitHub mirror, where nothing runs (GD.5) | **DECIDED** by the user, 2026-10-20: `.ngit/act/workflows/ci.yml` runs the five jobs on MIL - Offline's coordinator with Docker behind its guard (GD.10), the 23 integration suites included, on the made-up fixture (AD.6). A drift test fails when it and `ci.yaml` disagree. ngit-ci gives jobs no `.git`, so `changes` is dropped (everything runs) and `check-migrations.sh` clones `main` for its base; `services:` stays refused, so Postgres starts with `docker run`. Image layers are cached through ngit-ci's cache server (`type=gha`, Docker's built-in builder, since buildx's usual one runs privileged); untried, and if it fails the backend binary is built outside Docker with the Rust cache instead. ngit-ci keeps maintainers' cache apart from each stranger's. **Written 2026-10-21, not yet run on the coordinator:** the workflow, its drift test `webrtc/scripts/gitworkshop/test_ci_workflows.py` (22 tests; the workflow runs it first), and `webrtc/ci/ngit/docker-compose.ngit.yaml`, which builds `dump.sql` and the Postman files into the database and Newman images because the guard refuses folder mounts (the user's choice of three, 2026-10-21). Also decided that day: the schema check compares `schema.sql` without its comment lines, since the made-up dump's comments differ; the migrations job reads `main` from `BASE_REPO_URL` (`autodrafter-test` until migration day). Differences that check less than GitHub: on a push to `main` the migration check compares `main` with itself, and a branch behind `main` fails it until rebased |
| AD.3 | **Release, rollback and production deploy** (`release.yaml`, `rollback.yaml`, `deploy-production.yaml`, all signing in through the same federation) | Each has a replacement that runs from gitworkshop, since nothing runs on GitHub (GD.5, 2026-10-16). `release.yaml`'s `git describe` labels start again from the single commit, since the tags stay on the archive | **DECIDED** by the user, 2026-10-20, with AD.1: maintainer-run scripts in `webrtc/scripts/deploy/`: `deploy-production.sh <sha>` (refuses images the test server never ran; nothing rebuilt), `rollback.sh <sha>`, and `release.sh <version> <sha>`, which pushes the tag through ngit and adds the version as a tag on that commit's images. A release is the tag only; no release notes page replaces GitHub Releases. Not built |
| AD.4 | **Where reports about the web app go.** Since `9eb22b5d` (2026-10-08) there is no "Report an Issue" button: people report from the MoreInLaw phone app, which drafts a fix and sends it as a gitworkshop pull request to `autodrafter-test` (VD's `AD_REPO_OWNER`/`AD_REPO_ID`). The server still has `POST /api/tickets` and the GitHub issue outbox (`services::github_issue_outbox`, `HOST_GITHUB_REPO_URL`, and the Host's own repository from the `github_config` tab), but no code in either app calls it. A ticket still filed to `main-dev-gh/MIL-Online` after the archive (GD.2) would get a 4xx and end `abandoned` | On migration day VD's `AD_REPO_*` point at the team repository (with VD's GA.4). Before the archive, nothing still files to `main-dev-gh/MIL-Online`. Not the GitHub mirror, where nothing runs (GD.5) | **DECIDED** by the user, 2026-10-20: empty `HOST_GITHUB_*` on the test and production servers before the archive (no code change; such tickets wait as `pending`, the Host's own repository keeps working), and remove the GitHub outbox later as its own change. Not done yet. Not checked: whether the servers set `HOST_GITHUB_*` today |
| AD.5 | **The personal data is gone from what is published** (GD.2) | `main`'s files hold no `*.dump`, no `dump.sql` with user rows, before the single commit is made; a scan of that one commit finds none | **TODO.** Since 2026-10-15 only `main`'s files are published, so this is a change to `main` (removing the dumps, AD.6), not a history rewrite. **Tools ready 2026-10-16:** `to-gitworkshop.sh` makes the single commit and refuses it while anything real is left, `verify-gitworkshop.sh` checks the result. A dry run on `teammate-c-dev` refuses: the five backups and 84 real values in 25 files outside the dump (C5, C15). **2026-10-20, the user's decision:** the five backups and `NOSTR_INTEGRATIONS.md` (four test accounts' nsecs) stay on GitHub, unchanged, until migration day; until then `to-gitworkshop.sh` leaves them out of what it sends (`leave-out.txt`). On migration day they are deleted from `main` (Migration-day list, item 1) and the list is emptied |
| AD.6 | **CI keeps its test data.** CI loads `webrtc/db/dump.sql` (`docker-compose.yaml` mounts it as the init script), real rows included | CI runs on a fixture with no personal data, so the fixture can be published | **READY** 2026-10-16: made-up copies of `dump.sql` and the 23 collections in `webrtc/ci/ngit/`, written by `webrtc/scripts/gitworkshop/make-clean-fixture.py`; all 23 suites pass on them with the real files' counts (464 requests, 960 assertions), and the guard finds nothing real. CI still reads the real files until migration day swaps the copies in (TODO C17) |
| AD.7 | **The secrets are gone from what is published, and the live ones are rotated** (Q.7) | The live credential is rotated (whatever happens to the migration); the old database password is confirmed changed; the Q.7 scan of the single commit finds nothing | **TODO** — Database password confirmed changed by the user, 2026-10-15. The credential's rotation is urgent and needs its account's owner: it is no longer published (GD.2), but stays readable on private GitHub and on the archive. Of Q.7's findings only the four test-persona nsecs in `NOSTR_INTEGRATIONS.md` are still at `HEAD` and must leave `main` (on migration day, the user's decision 2026-10-20; until then `to-gitworkshop.sh` leaves the file out). **Dry run 2026-10-20:** gitleaks 8.21.2 on the single commit `to-gitworkshop.sh` made from `teammate-c-dev` found 6, all harmless: two `YOUR_API_KEY` placeholders, a fixed WebSocket handshake key, a sample JWT in a redaction test, and a TURN password derived from the test secret `deadbeefsecret` |

## 4. Before migration day

| # | Requirement | Check | Status |
|---|---|---|---|
| GP.1 | ngit 3.0.3 or later wherever it is used | `ngit --version` | **TODO.** 3.0.3 on dev3's laptop, 2026-10-14; others unchecked |
| GP.2 | Every developer has a Nostr identity | | **TODO.** VD's accounts (its GP.2) may cover MIL - Online's developers; check against GD.12's 26 authors |
| GP.3 | A scratch repository proves the push (Q.6) of GD.2's single commit | The push succeeds and a fresh clone matches | **TODO.** A one-commit snapshot of `HEAD` with the dumps removed by hand was pushed on 2026-10-15 (`autodrafter-test`, 17.3 MiB); repeat with the real single commit once `main` is clean. Re-checked 2026-10-16 with `verify-gitworkshop.sh`: it fails the guard (see the state log); from now on test pushes go only through `to-gitworkshop.sh` |
| GP.4 | Your own commits on gitworkshop show your npub, and GitHub keeps your usual identity | VD's 3.4 | **TODO** |
| GP.5 | The rehearsal passes on a test repository | Each step in the migration doc ran for real | **TODO.** Test repository chosen 2026-10-15: `autodrafter-test` on the user's test key `npub1kz3y…nqj5h` (URL in the state log). Rehearsal not started. **Since 2026-10-15** the method to rehearse is the one-commit one ([Migration-day list](GITWORKSHOP_MIGRATION.md#migration-day-list)), including the mirror push fast-forwarding over the single commit between two local folders (TODO C13). **2026-10-20:** `to-gitworkshop.sh --push --replace` overwrote `autodrafter-test` with a clean one-commit copy of `teammate-c-dev` (`df1202d4`); `verify-gitworkshop.sh` and a fresh clone confirm it. Signed with the repository owner's key through a scratch `HOME` (ngit reads `$HOME/.gitconfig`, not `GIT_CONFIG_*`). **Rehearsed 2026-10-20 (C13): Migration-day items 1–3** in a scratch clone with C17 done in it: item 1's first check could never pass (fixed in the doc), the guard and gitleaks pass, the single commit lands identically in two local folders, the mirror push fast-forwards, and a remade single commit is refused. Item 6's checks pass on `autodrafter-test`, **but five proposal refs (`refs/nostr/…`, by `npub1wpjx…` "christian-dev") still carry the old 2026-10-15 snapshot with real npubs** (guard: 321 findings). Items 4, 5 and 7 not rehearsed |
| GP.6 | The mirror to GitHub exists (GD.5) | A gitworkshop merge reaches the new GitHub repository's `main` as a fast-forward, with the same commit id | **TODO.** A plain fetch and push, nothing rewritten; VD's `to-github.sh` is not needed (2026-10-16) |
| — | VD's intake bridge rows (its GP.4, GP.8) | MIL - Online never had an intake bridge | **N/A** |
| — | VD's LFS rows (its GD.4, GA.5) | No LFS here | **N/A** |

## 5. Migration day

| # | Requirement | Check | Status |
|---|---|---|---|
| GS.1 | GitHub is frozen | The announcement is sent | **TODO** |
| GS.2 | The single commit of `main`'s files (GD.2, GD.13) | `git rev-list --count` is 1, no parent, author and committer the team npub at `+0000`, tree equal to `origin/main^{tree}` (Migration-day list, 2 and 3) | **TODO** |
| GS.3 | The team repository is published | | **TODO** |
| GS.4 | It matches GitHub | A fresh clone's `main` is the single commit, the only ref, no tags; identities the team npub alone; `health.status: ok` (Migration-day list, 6) | **TODO** |
| GS.5 | The maintainers have accepted | `ngit repo --json` lists each `confirmed` | **TODO** |
| GS.6 | GitHub holds the same `main` | The new GitHub repository and the team repository serve the same commit id (Migration-day list, 4 and 5) | **TODO** |
| GS.7 | One real pull request has gone end to end on gitworkshop, ngit-ci and deploy included, and reached the GitHub mirror (AD.1, AD.2, GD.5) | | **TODO** |
| GS.8 | The old repository is archived (GD.2), once GS.4 and GS.6 pass | `gh repo view main-dev-gh/MIL-Online --json isArchived,visibility`: archived, private. Never deleted | **TODO** |

## 6. Developers and after

| # | Requirement | Status |
|---|---|---|
| GT.1 | Every developer is set up: a fresh gitworkshop clone that commits as their npub, and the guard (GD.11) | **TODO** |
| GT.2 | Everyone works the new way | **TODO** |
| GT.3 | The freeze ends | **TODO** |
| GA.1 | The docs describing the old flow are updated (CLAUDE.md's CI/CD and commit sections, `webrtc/docs/`) | **TODO** |
| GA.2 | The mirror push is automatic | **TODO**, optional |
