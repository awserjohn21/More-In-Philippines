# Moving MIL - Online's development to gitworkshop

The findings and the steps for moving MIL - Online from GitHub to a team
repository on gitworkshop.dev. The checklist with each row's status is
[GITWORKSHOP_MIGRATION_REQUIREMENTS.md](GITWORKSHOP_MIGRATION_REQUIREMENTS.md);
the dated log is [GITWORKSHOP_STATE.md](GITWORKSHOP_STATE.md).

**Status, 2026-10-15: draft.** Nothing has run yet, apart from one test
snapshot on `autodrafter-test`. **On migration day no history moves**
([One commit, no history](#one-commit-no-history)). MIL - Offline went through
the same move first, and its `mil-offline/docs/gitworkshop/GITWORKSHOP_MIGRATION.md` holds
the tested commands. The steps below name the MIL - Offline section to adapt;
a step gets its own commands here only once they have run for real on
MIL - Online.

---

## Part A: What was checked

### A.1 What is the same as MIL - Offline

The tool facts: what can be migrated (code, branches, tags; not issues or pull
requests), what gitworkshop lacks, ngit-ci, and encrypting before Blossom.
MIL - Offline's A.1, A.2, A.4 and A.5.

### A.2 What is different: personal data in history (2026-10-14)

`webrtc/db/dump.sql` is the CI fixture and holds real users' data. It has
**149 versions in history, 4.6 GB in total**. Seven shared-database backups
(`shared_auto_db_backup_*.dump`) are in history too, five still at `HEAD`
(four at the root, one in `db_backups/`), and three ~19 MB copies
(`dump.sql.new`, `.clean`, `.bak`).

Measured with:

```bash
git rev-list --objects --all \
  | git cat-file --batch-check='%(objecttype) %(objectsize) %(rest)' \
  | awk '$1=="blob" && $2>1000000 {n[$3]++; s[$3]+=$2}
         END {for (p in n) printf "%6.1f MB %3d versions %s\n", s[p]/1048576, n[p], p}' \
  | sort -rn
```

GitHub's copy is private. A grasp server's is public and cannot be taken
back, so the full history must not be published as it is (requirements Q.5,
GD.2). **Settled 2026-10-15: no history is published**
([One commit, no history](#one-commit-no-history)). What is left is `main`'s
own files: `dump.sql` and the five backups are in them today, and must leave
`main` before the single commit is made (AD.5, AD.6).

### A.3 What is different: CI, CD and issue filing run on GitHub

- CI (`ci.yaml`): five jobs on self-hosted runners on main-org's PC.
- Deploy to the test server: Workload Identity Federation trusts only GitHub
  jobs on `main` (`GCP_WIF_PROVIDER` in `ci.yaml`).
- Production deploy, release and rollback: manual GitHub workflows.
- "Report an Issue" in the app files GitHub issues (`HOST_GITHUB_REPO_URL`).

So unlike MIL - Offline, a merge on gitworkshop is not enough: it has to
reach GitHub `main` (reverse copy) for anything to deploy (AD.1).

Three more consequences of the 2026-10-15 decision, both read in the code, not
tried:

- **A new GitHub repository needs everything set up again** (AD.1, AD.3):
  Google trusts only jobs on this repository's `main` (CLAUDE.md; the
  condition itself is set in Google Cloud and was not read), so the new one
  needs its own trust; the self-hosted runners
  are registered per repository; secrets and variables are per repository.
- **The deploy job does not run for a reverse copy.** `ci.yaml`'s `merged-pr`
  job lets deploy run only when GitHub's API names a merged pull request for
  the pushed commit. The reverse copy pushes `main` directly, so every deploy
  would be skipped (AD.1).
- **An archived repository is read-only,** so "Report an Issue" tickets
  filed to `main-dev-gh/MIL-Online` (`HOST_GITHUB_REPO_URL`) would all fail
  and end `abandoned` once it is archived. AD.4 must be settled before
  migration day.

### A.4 What is different: secrets in history (2026-10-14)

Since 2026-10-15 none of this history is published; what matters is what
is still at `HEAD` (the test-persona nsecs in `NOSTR_INTEGRATIONS.md`), and
the live credential, readable on private GitHub today and still to rotate.

Every version of every file under 2 MB in history, dumps and binaries
excluded (7,694 blobs), was scanned for recognisable secret formats: Nostr
private keys, GitHub, Slack and Google tokens, AWS key ids and private-key
blocks. Findings were checked with the values masked; the summary is
requirements Q.7, and where each one is only in the gitignored state log.
The one that matters most: **a cloud credential in an old setup guide is
still live**, and readable now by anyone with access to the private GitHub
repository. Rotating it does not wait for the migration (AD.7).

The scan is a pattern scan: a password or token with no recognisable format
would not be found. A dedicated scanner (gitleaks or trufflehog) over the
single commit is part of AD.5/AD.7's check.

### A.5 What is different: commit authors (2026-10-14)

History carries 26 distinct author emails, personal Gmail addresses and a
student address among them. Since 2026-10-15 none of them is published: the
single commit is authored by the team npub. The authors file is still needed
for the reverse copy, but only for the developers who will commit on
gitworkshop (GD.12).

### One commit, no history

**Decided by the user on 2026-10-15, the same decision as MIL - Offline's
that day** (VD's GITWORKSHOP_MIGRATION.md, "One commit, no history"). On
migration day neither repository receives the history: the team repository
on gitworkshop and a **new** GitHub repository each start from **one and the
same commit**, holding `main`'s files and nothing else. No authors, no
dates, no commit messages, no branch names. Only `main` moves; other
branches and the tags do not, and unfinished work comes back as `pr/*`
branches (VD 3.1, step 5).

![Migration day: the old GitHub repository's main files become one new commit with no parent, authored by the team npub and dated in UTC; it is rehearsed in two local folders, pushed first to a new private GitHub repository and last to the team repository on gitworkshop, so both hold the same commit id; afterwards merges happen on gitworkshop and the reverse copy fast-forwards the new GitHub, where deploys run. The old repository is archived as the private backup](one-commit-migration.svg)

- **A new GitHub repository, not a squash of the old one.** GitHub keeps a
  read-only `refs/pull/<n>/head` for every pull request ever opened (114
  here), and no push removes it, so a squash would leave the whole history,
  `dump.sql` included, fetchable. Its account and name will be provided
  later.
- **The old repository stays, archived and private,** as the backup of the
  full history, the 248 issues, the 114 pull requests and the releases.
  Never delete it. It still holds the personal data and the secrets, so it
  stays private for good.
- **`main`'s files must be clean first.** The commit is made from `main`'s
  tree as it is: `dump.sql`, `dump.sql.*` and the `*.dump` backups leave
  `main` (CI moves to a fixture without personal data, AD.6), and the
  test-persona nsecs leave `NOSTR_INTEGRATIONS.md`, before migration day.
  Then the single commit is scanned (AD.5, AD.7).
- **Made once, then pushed to both:** GitHub first, because a mistake there
  can be deleted and redone; gitworkshop last, because a push there is public
  for good. Pushing the same object guarantees the same id.
- **Author and committer: More In Law's team npub**
  (`npub10s66qv7qjlrvpscqt87nguln2ug69d39j2qnk74agkgz07dswhvs0hw08v`), as
  `<npub> <npub>`, the user's choice of 2026-10-15. The reverse copy leaves a
  commit byte for byte when the authors file gives its npub no single GitHub
  identity, so the commit keeps its id on the way back and every reverse copy
  is a fast-forward. **The team npub must not be mapped to one GitHub
  identity in MIL - Online's authors file.** Not rehearsed (GP.5).
- **Dated in UTC** (`+0000`).
- **Only the history is hidden, not the files.** Docs and comments that name
  people, branches such as `teammate-c-dev`, emails or home-directory paths go
  public as they are. Scrubbing them is a separate task (TODO C15).

---

## Part B: The migration, step by step

### Phase 0: Decide

GD.1 to GD.13 in the requirements. GD.2 was decided on 2026-10-15: no
history. Still open: the team repository's name (GD.3), the new GitHub
repository's account and name (GD.5), and the migration day (GD.7).

**Not waiting for any decision: rotate the live credential (AD.7).** It is
readable on private GitHub today, and stays so on the archived repository.

### Phase 1: Before migration day

1. **Rotate the live secrets (AD.7).** The live credential; confirm the old database
   password was changed.
2. **Clean `main`'s files (AD.5, AD.7).** Remove the dumps and backups and
   the test-persona nsecs from `main`, then scan the tree with gitleaks or
   trufflehog and for user rows. No history is rewritten.
3. **CI fixture without personal data (AD.6).** Comes before 2: CI loads
   `dump.sql` today.
4. **Author mapping (GD.12),** for the reverse copy only: the developers who
   will commit on gitworkshop. MIL - Offline's `GITWORKSHOP_AUTHORS.md`.
5. **ngit everywhere (GP.1).** MIL - Offline 1.1.
6. **Nostr identities (GP.2).** MIL - Offline 1.2.
7. **Prove the push on a scratch repository (GP.3, Q.6).** MIL - Offline 1.3.
   Pushing one commit was shown on 2026-10-15 (17.3 MiB, `autodrafter-test`);
   repeat it with the real single commit once 2 is done.
8. **Commits under your npub (GP.4).** MIL - Offline 3.4.
9. **Reverse copy to GitHub (GP.6, AD.1).** MIL - Offline's GP.7,
   `scripts/to-github.sh`.
10. **CI on gitworkshop pull requests (AD.2, GD.10).** MIL - Offline's
    `NGIT_CI.md`.
11. **The push guard (GD.11).** MIL - Offline's GD.14.
12. **Rehearse on a test repository (GP.5),** the one-commit method of the
    Migration-day list below, including the reverse copy fast-forwarding over
    the single commit between two local folders. MIL - Offline 1.4. The test
    repository is `autodrafter-test` on the user's test key (user's choice,
    2026-10-15):
    https://gitworkshop.dev/npub1kz3y64xq7u27tyhreh30t7cn0056ychmgdsl7fd5atg6dldk845s3nqj5h/relay.ngit.dev/autodrafter-test

### Phase 2: Migration day

MIL - Offline 2.1 to 2.7, with MIL - Online's GS.1 to GS.7. GS.7 includes a
deploy reaching the test server. Where those steps clone, push or compare a
history, the Migration-day list below wins.

#### Migration-day list

Adapted on 2026-10-15 from MIL - Offline's items 4, 5, 7, 12 and 13. **Not
run, not rehearsed:** commands get confirmed here only once they ran on
`autodrafter-test` (GP.5). `<team-repo>` is GD.3's name, `<new-github-url>`
GD.5's.

1. **Freeze GitHub (GS.1), and take `main` alone.** In a clone of
   `main-dev-gh/MIL-Online`, check `main`'s files are clean:
   ```bash
   git fetch origin main
   git ls-tree -r --name-only origin/main | grep -E '\.dump$|db/dump\.sql' && echo "NOT CLEAN"
   ```
   Then the scan of AD.5/AD.7 on that tree.
2. **Make the one commit.**
   ```bash
   T=npub10s66qv7qjlrvpscqt87nguln2ug69d39j2qnk74agkgz07dswhvs0hw08v
   when="$(date -u +%s) +0000"
   root="$(GIT_AUTHOR_NAME=$T GIT_AUTHOR_EMAIL=$T GIT_AUTHOR_DATE="$when" \
           GIT_COMMITTER_NAME=$T GIT_COMMITTER_EMAIL=$T GIT_COMMITTER_DATE="$when" \
           git commit-tree --no-gpg-sign -m "chore: start from one commit" 'origin/main^{tree}')"
   echo "$root"                                   # both repositories must end on it
   ```
3. **Rehearse into two local folders,** nothing published:
   ```bash
   git init -q --bare /tmp/one-github.git && git init -q --bare /tmp/one-gitworkshop.git
   git push /tmp/one-github.git "$root:refs/heads/main"
   git push /tmp/one-gitworkshop.git "$root:refs/heads/main"
   git rev-list --count "$root"                   # 1
   git cat-file -p "$root"                        # no parent line; "$T <$T> … +0000"
   [ "$(git rev-parse "$root^{tree}")" = "$(git rev-parse 'origin/main^{tree}')" ] && echo same files
   ```
   Then prove the reverse copy fast-forwards over it: commit once in a clone
   of `/tmp/one-gitworkshop.git` as a developer's npub, push, and run
   MIL - Offline's `scripts/to-github.sh /tmp/one-gitworkshop.git
   /tmp/one-github.git main`. One new commit and no refusal; a refusal means
   the single commit got a new id, so check its author.
4. **The new GitHub repository (GD.5).** Create it private and empty, with no
   README. Push, then check:
   ```bash
   git push <new-github-url> "$root:refs/heads/main"
   git ls-remote <new-github-url>                 # main alone, at $root
   ```
   Before anyone relies on it: a Workload Identity Federation trust for it
   (AD.1, AD.3), the self-hosted runners registered to it, the Actions
   secrets and variables added again, `merged-pr` handled so a reverse copy
   deploys (AD.1), `HOST_GITHUB_REPO_URL` moved (AD.4), and the reverse copy
   pointed at it.
5. **The team repository, last** (permanent):
   ```bash
   git push nostr://<lead-npub>/<team-repo> "$root:refs/heads/main"
   ```
   Run it only once 4 has passed.
6. **Check it,** in a fresh directory: clone with plain git from a grasp
   server, set `origin` to the `nostr://` URL, then `git rev-parse
   origin/main` equals `$root`; `git rev-list --count --all` is 1;
   `git log --all --format='%an <%ae>%n%cn <%ce> %ad' | sort -u` is the team
   npub alone, `+0000`; no other branches, no tags; `ngit repo --json`
   `health.status: ok`. MIL - Offline's item 7 has the commands.
7. **Archive the old repository** once 4 and 6 pass:
   `gh repo archive main-dev-gh/MIL-Online --yes`. Private, read-only,
   **never deleted.**

### Phase 3: Developers

MIL - Offline 3.1 to 3.3 (GT.1 to GT.3).

### Phase 4: After the migration

GA.1, GA.2: update CLAUDE.md's CI/CD and commit sections and `webrtc/docs/`
(including the repository name in `CLAUDE.md` and the workflows), and
automate the mirror push.

How a change travels once the move is done: the planned design, not built or
rehearsed yet (GP.5, GP.6), with the undecided parts drawn dashed.

![After migration day: a developer commits as their npub and the push guard refuses real data; the change goes to gitworkshop as a pull request, whose checks are not decided yet; a maintainer merges it into main on gitworkshop; to-github.sh, run by hand, turns each npub into the person's GitHub name through a local authors file and fast-forwards the new private GitHub repository's main; its CI runs, and deploy reaches the test server through its own Google Cloud trust. The old repository stays archived as the private backup; where Report an Issue tickets go is not decided](after-migration-mirror.svg)

---

## Rollback

To write before migration day. Until then nothing has moved, and GitHub is
the only repository.
