# Moving to gitworkshop: the simple guide

**Who this is for:** everyone on the MoreInLaw - Online team. Read "For everyone",
then the part for your role:

- [Developers](#developers): you write code and open pull requests.
- [Maintainers](#maintainers): you also merge, deploy and make releases.
- [The migration-day runner](#the-migration-day-runner): the one person who
  does the move itself.

This guide says what to do in plain words. The full details, and the reasons
behind each choice, are in [GITWORKSHOP_MIGRATION.md](webrtc/docs/gitworkshop/GITWORKSHOP_MIGRATION.md).
What is done and what is left is in
[GITWORKSHOP_MIGRATION_REQUIREMENTS.md](webrtc/docs/gitworkshop/GITWORKSHOP_MIGRATION_REQUIREMENTS.md).
If this guide and those files disagree, those files are right, and this guide
needs fixing.

Short answers to common questions (branch names, which copy you are in,
pull requests) are in [GITWORKSHOP_QUICK_GUIDE.md](GITWORKSHOP_QUICK_GUIDE.md).

---

## For everyone

### What is changing

Today our code lives on GitHub. **On migration day, Wednesday 2026-10-28,** it
moves to a team repository on **gitworkshop**.

After that day:

- You open pull requests on gitworkshop, not on GitHub.
- A maintainer merges them on gitworkshop.
- The checks (CI) run on gitworkshop, through **ngit-ci**.
- Deploys start from gitworkshop.
- GitHub is only a copy (a **mirror**). Nothing runs there, and nobody merges
  there.

**The old history does not move.** The new repository starts with one single
commit that holds today's files. The old GitHub repository is kept, private
and read-only, as a backup. It is never deleted.

**Everything on gitworkshop is public, forever.** It cannot be deleted later.
So no real user data, no private keys and no real names may ever go there.
A tool on your computer (the **push guard**) checks this before each push.

How a change travels after migration day:

![After migration day: a developer commits as their npub and the push guard checks the push; the change goes to gitworkshop as a pull request, where ngit-ci runs the checks; a maintainer merges it into main. After each merge the test server updates by itself and production is deployed by hand, and the commits are copied to the private GitHub mirror](webrtc/docs/gitworkshop/after-migration-mirror.svg)

How a deploy works:

![Deploying from gitworkshop: ngit-ci checks each merge; the mini PC deploys each new green commit to the test server by itself; by hand, a maintainer rolls back, deploys to production or makes a release](webrtc/docs/gitworkshop/gitworkshop-deploy-pipeline.svg)

### Words you will see

| Word | What it means |
|---|---|
| **gitworkshop** | The website where our repository, pull requests and reviews live: gitworkshop.dev |
| **Nostr** | The open network that gitworkshop is built on. Your account is a pair of keys, not a username and password |
| **npub** | Your public key, starting `npub1…`. It is your name on gitworkshop. Safe to share |
| **nsec** | Your private key, starting `nsec1…`. It is your password. **Never share it, and never put it in a file in the repository** |
| **ngit** | The command-line tool that connects git to gitworkshop |
| **ngit-ci** | The service that runs our checks (build, tests, lint) on gitworkshop. It runs on our own server, `serverlan` |
| **push guard** | A git hook on your computer. It stops a push that holds real user data, a private key, or a name that is not an npub |
| **mirror** | The new private GitHub repository. It only receives copies. Nothing is merged or run there |
| **maintainer** | A person who can merge pull requests and deploy |
| **migration day** | Wednesday 2026-10-28, the day of the move |

### The freeze

On migration day, GitHub is **frozen**: nobody pushes or merges there. The
freeze ends when the runner says the new repository is ready. Who announces
the freeze is [not decided yet](#not-decided-yet).

**Before the freeze:** push your unfinished work to GitHub, so you can bring
it over later ([step 6](#6-bring-over-unfinished-work)).

---

## Developers

### What you need

| You need | At least | How to check |
|---|---|---|
| git | 2.36 | `git --version` |
| ngit | 3.0.3 | `ngit --version`. To update: `ngit update` |
| Python 3 | any recent | `python3 --version`. The push guard needs it |
| Node.js | the version in `webrtc/.nvmrc` | `nvm use` in `webrtc/` |
| Rust | as today | `cargo --version` |
| A Nostr account | | dev3 gives you one ([step 1](#1-log-in-with-your-nostr-account)) |
| A private copy of the real test data | | See the note in [step 5](#5-install-the-push-guard) |

### Set up once

#### 1. Log in with your Nostr account

dev3 makes an account for you, so it does not carry your own name. It is
yours alone: every developer gets their own. You get two things by private
message:

- your **npub** (`npub1…`): your public name. Safe to share.
- your **nsec** (`nsec1…`): your private key. Treat it like a password.

Log in. `read -rs` lets you paste the nsec without it showing on screen or
being saved in your shell history:

```bash
read -rs NSEC            # paste your nsec1… and press Enter (nothing shows)
ngit account login --nsec "$NSEC"
unset NSEC
ngit account whoami      # must print the npub dev3 gave you
```

Then keep the nsec only in a password manager, and delete the message it
came in. Never put it in a file in a repository, a chat, an issue or a pull
request. If you think it leaked, tell dev3 at once: you get a new pair, and
the old one is no longer used.

Your profile is public. Do not put your real name, your GitHub username, your
photo or anything else that names you in it.

MoreInLaw - Online accounts are still being set up (GP.2). Ask dev3 if you have not
received yours.

#### 2. Make git use your npub

Put your npub on every commit you make in a gitworkshop clone. Run this once:

```bash
N=npub1...   # your npub
git config --file ~/.gitconfig-nostr user.name  "$N"
git config --file ~/.gitconfig-nostr user.email "$N"
git config --file ~/.gitconfig-nostr commit.gpgsign false
git config --file ~/.gitconfig-nostr tag.gpgsign false
git config --global 'includeIf.hasconfig:remote.*.url:nostr://**.path' ~/.gitconfig-nostr
```

Signing is turned off on purpose: a signature can be traced back to you.
Your other clones (GitHub, other projects) keep your usual name.

#### 3. Clone the new repository

Clone it fresh. Do not add a GitHub remote.

```bash
L=npub10s66qv7qjlrvpscqt87nguln2ug69d39j2qnk74agkgz07dswhvs0hw08v   # the team account
git clone https://relay.ngit.dev/$L/MoreInLaw-Online.git autodrafter
cd autodrafter
git remote set-url origin nostr://$L/relay.ngit.dev/MoreInLaw-Online
```

We clone over `https://` first because cloning straight from `nostr://` has
hung before. Then `origin` must be the `nostr://` address, or ngit cannot find
the repository.

#### 4. Check your name

```bash
git config --local --unset user.name; git config --local --unset user.email
git var GIT_AUTHOR_IDENT      # must start with your npub
```

If it shows your real name, step 2 did not work. Fix it before you commit.

#### 5. Install the push guard

From the new clone:

```bash
h="$(git rev-parse --git-path hooks)"
[ ! -e "$h/pre-push" ] || grep -q '^# moreinlaw-push-guard' "$h/pre-push" || mv "$h/pre-push" "$h/pre-push.previous"
cp webrtc/scripts/gitworkshop/hooks/pre-push "$h/pre-push"
```

On every push to gitworkshop, the guard refuses:

- any real user data, when it has the real `dump.sql` and Postman files to compare with
- any private key (`nsec1…`), backup file or env file
- any commit whose author or committer is not an npub
- any commit from the old GitHub history

**Note: the real-data comparison is optional.** The real files are private and
the repository holds only made-up data, so most clones do not have them. Without
them the guard prints "skipping the real-data comparison" and the push goes on;
the author, key, file and history checks above always run. If you do have a
private copy, point the guard at it and it checks that too:

```bash
export GITWORKSHOP_REAL_DUMP=/path/to/private/dump.sql
export GITWORKSHOP_REAL_POSTMAN=/path/to/private/postman
```

#### 6. Bring over unfinished work

Your branches on GitHub do not move by themselves. To bring one over, replay
your own commits on top of the new single commit, as your npub. In the new
clone:

```bash
git fetch <path to your old GitHub clone> <branch>:old/<branch> main:old/main
git switch -c pr/<topic> old/<branch>
git rebase --onto origin/main old/main --exec 'git commit --amend --no-edit --reset-author'
git branch -D old/<branch> old/main
```

`old/main` must be GitHub's `main` as it was frozen on migration day. Use this
only for a branch that holds **your** commits alone: every replayed commit
becomes yours. Then open a pull request as below.

### Day to day

1. **Make a branch** named `pr/<topic>`, for example `pr/fix-login`. Only a
   branch whose name starts with `pr/` opens a pull request. Any other name is
   a plain push to the repository.
2. **Run the checks before you push**, the same as today:
   - from `webrtc/`: `npx tsc -b`, `npm run lint`, `npm test`
   - from `webrtc/src-rust/`: `cargo test --workspace --lib --bins`
3. **Open the pull request:** `git push -u origin pr/<topic>`. With one
   commit, its subject and body become the title and description.
4. **Wait for ngit-ci.** It runs the checks on your pull request. See the
   result in the repository's **Actions** tab on gitworkshop, or run
   `ngit ci status <commit id>`.
5. **Fix and update:** change your commit (amend or rebase), then
   `git push --force origin pr/<topic>`.
6. **Review** happens on gitworkshop. There is no "approve" button: write
   "approved" in a comment.
7. **A maintainer merges it.**

### Never do this

- **Never use `ngit send`.** It skips the push guard.
- **Never push real user data, a private key or an `.env` file.** A push to
  gitworkshop cannot be taken back.
- **Never push to or merge on GitHub** after migration day.
- **Never push the old GitHub history** to gitworkshop. The guard stops it.

---

## Maintainers

Do everything in [Developers](#developers) first. Then you also need the
following.

### What you need

| You need | How to get it or check it |
|---|---|
| To be a maintainer of the repository | The lead adds you, then you accept: `ngit repo accept --json`. Until you accept, your merges do not count |
| A Google account in our Google Cloud project | Ask an owner (admin, dev3, dev4 or dev6) |
| Permission to act as `cd-deployer` | An owner gives your Google account the "Service Account Token Creator" role on `cd-deployer`. Each use is logged |
| gcloud | `gcloud --version`. Then sign in: `gcloud auth login` |
| Docker | `docker info`. Needed to build images |
| jq | `jq --version` |
| Your npub in git | `git config --global nostr.npub npub1...` (needed by `release.sh`) |

All deploy scripts are in `webrtc/scripts/deploy/`. Each one takes a commit
id from gitworkshop's `main`. Each one first checks, and refuses to do
anything if something is wrong. When it refuses, the server is not touched.

### Merging

1. Check that ngit-ci is green for the pull request:
   `ngit ci status <commit id> --require-ci-trust maintainer-directed`
   (it fails unless the checks passed).
2. Press **Merge** on the pull request's page on gitworkshop, or run
   `ngit pr merge --require-ci-trust maintainer-directed`, which refuses
   unless the checks passed.

There is no branch protection on gitworkshop. **You** are the gate: never
merge without a green result.

### The test server updates by itself

After a merge, a timer on the mini PC checks `main` every 5 minutes. When it
finds a new commit with green checks, it deploys it to the test server. You do
nothing. If the checks are not green yet, it tries again on its next run.

Until migration day this timer is **off**, and GitHub still deploys the test
server.

To deploy one commit to the test server by hand (for example while the timer
is off):

```bash
webrtc/scripts/deploy/deploy-test.sh <commit id>
```

It builds the four images on your machine, so it takes a while.

### Production: always by hand

Production never updates by itself.

```bash
webrtc/scripts/deploy/deploy-production.sh <commit id>
```

- It builds nothing. It only uses images the test server already ran. So
  deploy to the test server first.
- It asks you to **type the production server's name** before it goes on.
- To roll production back, run it again with an older commit id.

### Rolling back the test server

```bash
webrtc/scripts/deploy/rollback.sh <commit id>
```

Use it when the test server has a problem its own health check did not catch.
It needs the old commit's images. The registry keeps the last 10 of each,
plus any with a release label.
It never undoes database changes.

### Making a release

```bash
webrtc/scripts/deploy/release.sh 0.9.1                 # main's latest commit, "alpha"
webrtc/scripts/deploy/release.sh --stage beta 1.0.0 <commit id>
```

- The version has no `v` in front: `0.9.1`, not `v0.9.1`.
- Stages: `alpha` (the default), `beta`, `"release candidate"`, `stable`.
- It needs green checks, and the commit must already have reached the test
  server.
- A version number is never used twice.
- It adds a tag on gitworkshop and puts the version on the commit's images.

### Copying to the GitHub mirror

Not ready yet (GP.6). The copy will turn each developer's npub into their
GitHub account name. Until it is built, ask dev3.

---

## The migration-day runner

You do the move itself, in one sitting. Plan for half a day.

### What you need

| You need | Why |
|---|---|
| The team account's key, logged in to ngit | Only the team account can replace the placeholder on `MoreInLaw-Online` |
| Admin on `main-dev-gh/MIL-Online` on GitHub, and `gh` | To archive it at the end |
| The new GitHub repository's account and name | Not given yet ([Not decided yet](#not-decided-yet)) |
| A private copy of the real `webrtc/db/dump.sql` and `webrtc/postman/`, outside the repository | The guard compares with them, and `main` will not hold them any more |
| Docker and Python 3 | For the secret scan (gitleaks) and the data check |
| ssh access to the mini PC | To turn the deploy timer on at the end |

### The steps

Each step has exact commands in
[the migration-day list](webrtc/docs/gitworkshop/GITWORKSHOP_MIGRATION.md#migration-day-list). Use
those. Do one step, check it, then go on. **If a check fails, stop.** Do not
go on to a step that publishes.

1. **Freeze GitHub, and clean `main`.** Tell everyone. Remove what
   `leave-out.txt` lists from `main`. Save the real data copy first. Then run
   the checks, the data guard and gitleaks.
   *Check:* every check prints nothing, and gitleaks finds only the known
   harmless values.
2. **Make the one commit** from `main`'s files, as the team account, dated in
   UTC.
   *Check:* write down its id. Both repositories must end on it.
3. **Try it in two local folders.** Nothing is published yet.
   *Check:* one commit, no parent, same files as `main`.
4. **Push to the new GitHub repository,** created private and empty. Then turn
   its Actions off.
   *Check:* it has `main` only, at the id from step 2.
5. **Push to the team repository on gitworkshop.** This one is public and
   permanent, so it comes last. First check that `main` is still only the
   placeholder commit.
   *Check:* if `main` is anything else, someone pushed to it. Stop.
6. **Check it** from a fresh clone, and on every git server.
   *Check:* one commit, the team npub only, no other branches, no tags.
7. **Archive the old GitHub repository.** Only after 4 and 6 pass. Never
   delete it.

### After the steps

- **Add the maintainers** (`ngit repo edit --add-maintainer <npub> --json`),
  and ask each one to accept.
- **Empty `HOST_GITHUB_*`** on the test and production servers, so nothing
  files tickets to the archived repository (AD.4).
- **Turn the mini PC's deploy timer back on.** First point `AUTODEPLOY_REPO`
  in `/home/autodeploy/.config/autodeploy.env` at the team repository. Then
  `sudo systemctl enable --now autodeploy.timer`.
- **Do one real pull request from start to end:** pull request, ngit-ci
  green, merge, test server deploy, mirror (GS.7).
- **End the freeze,** and tell the developers to set up (GT.1 to GT.3).

---

## When something goes wrong

| You see | What it means | What to do |
|---|---|---|
| `refusing to publish a name or email that is not an npub` | A commit carries your real name | Redo [step 2](#2-make-git-use-your-npub) and [step 4](#4-check-your-name), then fix the commit: `git commit --amend --reset-author --no-edit` |
| `refusing to publish real data` | The push holds real user data | Remove it from the commits. Never push it anywhere public |
| `refusing to publish commits that are on GitHub` | You pushed old history | Bring the work over with [step 6](#6-bring-over-unfinished-work) |
| `skipping the real-data comparison: …` | Your clone has no private copy of the real files | Nothing: the push goes on. To check against a copy, set `GITWORKSHOP_REAL_DUMP` and `GITWORKSHOP_REAL_POSTMAN` ([step 5](#5-install-the-push-guard)) |
| `your Google sign-in has expired` | Your gcloud login ran out | `gcloud auth login`, then run the script again |
| `ngit-ci has no green result for …` | The checks did not pass, or did not finish yet | Wait for ngit-ci, or fix the pull request |
| The same check fails on every run with `error[E0786]: found invalid metadata files`, though the code did not change | ngit-ci's saved build cache is corrupt. The `code-quality` job deletes a corrupt one by itself, so this means another job's cache | A maintainer on `serverlan`, once no run is going: in `/srv/ngit-ci`, `docker compose stop coordinator`, delete that repository's folder under `work/act-job-cache/` in the `ngit-ci_coordinator-data` volume (its name is the sha256 of `30617:<owner hex>:<repository>`), then `docker compose up -d coordinator` and run the checks again |
| `… is not on main of …` | That commit was never merged | Use a commit id from `main` |
| `… is not in the registry` | The commit never reached the test server, or it is too old | Deploy it to the test server first, or pick a newer commit |
| `you did not type …` | The production name did not match | Run it again and type the name exactly |
| `… already exists on gitworkshop` | That version was released before | Pick the next version number |
| `the connection to … dropped after deploy-roll.sh may have started` | The deploy may be half done | Do **not** run it again. Look at the server first, or ask a maintainer |

---

## Not decided yet

These are open. This guide will change when they are decided.

- **The branch names** (GD.6). This guide uses `main` and `pr/<topic>`.
- **Who announces the freeze** (GD.7).
- **The new GitHub repository's account and name** (GD.5).
- **The list of npubs and GitHub accounts for the mirror** (GD.12). The user
  will provide it.
- **The mirror copy for MoreInLaw - Online** is not built yet (GP.6).
- **MoreInLaw - Online's Nostr accounts** are not all given out yet (GP.2).
- **The push guard needs real user data on every developer's machine.** As
  the guard works today, it refuses every push unless it can compare with a
  private copy of the real data. That puts real data on more machines than
  before. It should be fixed before migration day, as its own task.
- **How to undo the move** is not written yet
  ([Rollback](webrtc/docs/gitworkshop/GITWORKSHOP_MIGRATION.md#rollback)).
