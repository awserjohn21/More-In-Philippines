# gitworkshop: common questions

**Who this is for:** developers on the MoreInLaw - Online team who are unsure
how git works after the move. Short answers only. To set up your computer,
follow [MIGRATION_GUIDE.md](MIGRATION_GUIDE.md) first.

---

## Do I delete the GitHub repository after migration day?

**No.** The old GitHub repository is archived: private, read-only, and never
deleted. It is the backup of the old history.

**Keep your old GitHub clone** on your computer until your unfinished branches
are moved over ([step 6 of the migration guide](MIGRATION_GUIDE.md#6-bring-over-unfinished-work)).
After that you may delete it.

Never work in the old clone or push from it again.

## Is this copy gitworkshop or GitHub?

In the folder, run:

```bash
git remote -v
```

| `origin` shows | This copy is |
|---|---|
| `nostr://…/MoreInLaw-Online` | **gitworkshop.** Good |
| `https://relay.ngit.dev/…/MoreInLaw-Online.git` | gitworkshop, but not finished. Run the `git remote set-url` line in [step 3](MIGRATION_GUIDE.md#3-clone-the-new-repository) |
| `github.com/…/MIL-Online` | **the old GitHub copy.** Do not work here |

## Are the git commands the same?

**Yes.** `git commit`, `git pull`, `git push`, `git switch` and `git rebase`
all work as before. What changes:

| | GitHub | gitworkshop |
|---|---|---|
| Branch name | anything | your own branch, plus a dated twin `pr/<your-branch>-<YYYYMMDD>` |
| Open a pull request | push, then click a button | `pr.sh push` opens it |
| Update it | push more commits | `pr.sh push` again; after an amend, `pr.sh push --force` |
| Approve | the Approve button | write "approved" in a comment |
| Merge | | a maintainer does it on gitworkshop |

**Never use `ngit send`.** It skips the push guard. Use `git push`.

## Why must my branch start with `pr/`?

That is how gitworkshop knows it is a pull request.

- Push a `pr/…` branch: it opens a pull request, and the checks run on it.
- Push any other name: it tries to change the team repository directly.
  Only maintainers may do that.

## How do I create a branch?

**Once, your own branch.** Every developer works on one branch, named
after them. Its pull request twin `pr/<your-name>-<YYYYMMDD>` is made for you:

```bash
git switch main
git pull
git switch -c <your-name>         # for example: git switch -c alice
```

`pr.sh push` creates the twin the first time. You never create it by hand. After a
merge the next push makes a new dated twin, because pushing again to the name of a
merged pull request would only add a revision to that merged one.

While the pull request is open, each later `pr.sh push` sends your new commits
as a revision of it (`ngit send --in-reply-to`), using the id the first push
saved in `branch.<twin>.nostr-pr`. If a push stops because that id is missing,
copy the id from `ngit pr list` into the `git config` line it prints. If one
stops because a new pull request appeared, check it is yours before running
the `ngit pr close` line it prints.

## How do I change to another branch?

Commit your work first, then:

```bash
git branch                        # lists your branches; * marks the one you are on
git switch <branch>               # for example: git switch main
```

## How do I delete a branch?

Move off it first, then:

```bash
git switch main
git branch -d <branch>
```

If git says the branch is "not fully merged", it holds work that is not in
`main` yet. Only if you are sure you do not need it:

```bash
git branch -D <branch>            # deletes it anyway; that work is lost
```

This deletes the branch on your computer only. A pull request you already
pushed stays on gitworkshop.

## How do I push?

Always with `pr.sh push`. It pushes your branch and its twin `pr/<your-name>-<YYYYMMDD>` together:

| When | Command |
|---|---|
| The first push (opens the pull request) | `webrtc/scripts/gitworkshop/pr.sh push` |
| After a new commit | `webrtc/scripts/gitworkshop/pr.sh push` |
| After you changed a commit (amend or rebase) | `webrtc/scripts/gitworkshop/pr.sh push --force` |

**Do not use `git push --all`.** It also pushes branches that are not `pr/` ones.

## How do I push to `main`?

**You don't.** Changes reach `main` only through a pull request:

1. `pr.sh push` sends your `pr/<your-name>-<YYYYMMDD>` branch.
2. The checks run on it.
3. A maintainer presses **Merge** once the checks pass.

Maintainers too: they change `main` only by merging a pull request, never
with `git push`.

There is no branch protection on gitworkshop to stop a direct push to `main`,
so this rule is the only protection. A direct push skips the review and the
checks.

## How do I open a pull request?

Run `pr.sh push` from your own branch. **You do not merge into `main` yourself.**
It runs the checks, pushes your branch, moves its twin up to it and pushes
that, which opens the pull request.

A maintainer merges it once the checks pass and someone wrote "approved".

## Is there a shortcut for all this?

**Yes: `webrtc/scripts/gitworkshop/pr.sh`.** It does the safe version of the steps above
and refuses the rest.

```bash
webrtc/scripts/gitworkshop/pr.sh push           # checks, pushes your branch, then its pr/ twin
webrtc/scripts/gitworkshop/pr.sh push --force   # after an amend or rebase
webrtc/scripts/gitworkshop/pr.sh sync           # after a merge: brings main into your branch
```

`push` refuses a `pr/` branch, `main`, unsaved changes, a missing push guard, or
failing checks. If origin refuses your own branch, nothing is sent to the twin. If your
branch is pushed but the twin is not, run `push` again.

## What happens after my pull request is merged?

**Keep your branch.** Run `pr.sh sync`: it merges the latest `main` into your
branch and never rewrites history. Then commit and run `pr.sh push` as before. It
sees the old twin is merged, makes a new `pr/<your-name>-<YYYYMMDD>` (with `-2` for a
second one the same day) and removes the old twin from your computer. The old one stays
on gitworkshop, because a branch cannot be deleted there through `nostr://`.

There is one branch per developer, and a new dated twin for every pull request.

## I changed dump.sql or a Postman collection. What else?

**Make the same change in `webrtc/ci/ngit/`.** `webrtc/db/dump.sql` and
`webrtc/postman/collections` are the made-up copies, and `webrtc/ci/ngit/`
holds the same files for ngit-ci's integration tests. A migration's mirror
goes into both `dump.sql` files; a Postman change goes into both folders.
`check-migrations.sh` fails while they differ.

**Regenerate `schema.sql`.** CI rebuilds `webrtc/db/schema.sql` from
`dump.sql` and fails when the committed copy differs:

```bash
cd webrtc/src-rust && python3 ../scripts/make-schema.py
```

Commit `webrtc/db/schema.sql` if it changed.

**Point the push guard at the real data**, if you have a private copy of it.
Without these, the guard compares against `webrtc/db/dump.sql`, which is
made-up, and can report made-up values as real:

```bash
echo 'export GITWORKSHOP_REAL_DUMP=<private>/dump.sql' >> ~/.bashrc
echo 'export GITWORKSHOP_REAL_POSTMAN=<private>/postman' >> ~/.bashrc
```
