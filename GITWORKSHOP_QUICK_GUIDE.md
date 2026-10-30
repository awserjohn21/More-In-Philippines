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
| Branch name | anything | `pr/<topic>`, for example `pr/fix-login` |
| Open a pull request | push, then click a button | `git push -u origin pr/<topic>` opens it |
| Update it | push more commits | change your commit, then `git push --force origin pr/<topic>` |
| Approve | the Approve button | write "approved" in a comment |
| Merge | | a maintainer does it on gitworkshop |

**Never use `ngit send`.** It skips the push guard. Use `git push`.

## Why must my branch start with `pr/`?

That is how gitworkshop knows it is a pull request.

- Push a `pr/…` branch: it opens a pull request, and the checks run on it.
- Push any other name: it tries to change the team repository directly.
  Only maintainers may do that.

## How do I create a branch?

Start from the latest `main`:

```bash
git switch main
git pull
git switch -c pr/<topic>          # creates the branch and moves you onto it
```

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
git branch -d pr/<topic>
```

If git says the branch is "not fully merged", it holds work that is not in
`main` yet. Only if you are sure you do not need it:

```bash
git branch -D pr/<topic>          # deletes it anyway; that work is lost
```

This deletes the branch on your computer only. A pull request you already
pushed stays on gitworkshop.

## How do I push?

Always push one `pr/` branch at a time:

| When | Command |
|---|---|
| The first push of a branch (opens the pull request) | `git push -u origin pr/<topic>` |
| After a new commit | `git push` |
| After you changed a commit (amend or rebase) | `git push --force origin pr/<topic>` |

**Do not use `git push --all`.** It also pushes your branches that are not
`pr/` ones.

## How do I push to `main`?

**You don't.** Changes reach `main` only through a pull request:

1. You push your `pr/<topic>` branch.
2. The checks run on it.
3. A maintainer presses **Merge** once the checks pass.

Maintainers too: they change `main` only by merging a pull request, never
with `git push`.

There is no branch protection on gitworkshop to stop a direct push to `main`,
so this rule is the only protection. A direct push skips the review and the
checks.

## I have a branch. How do I open a pull request?

Rename it, then push it. **You do not make a second branch, and you do not
merge into `main` yourself.**

```bash
git branch -m pr/<topic>          # rename the branch you are on
git push -u origin pr/<topic>     # opens the pull request
```

A maintainer merges it once the checks pass and someone wrote "approved".

Next time, name the branch `pr/<topic>` from the start:

```bash
git switch -c pr/<topic>
```

## Is there a shortcut for all this?

**Yes: `webrtc/scripts/gitworkshop/pr.sh`.** It does the safe version of the steps
above and refuses the rest. You work on your own branch, and it moves the work
onto `pr/` for you.

```bash
git config pr.owner <your-name>                       # once per clone: lower case, letters, digits, dashes
webrtc/scripts/gitworkshop/pr.sh start <feature>      # makes <you>-<feature> and pr/<you>-<feature>, leaves you on the first
# ...commit on <you>-<feature>...
webrtc/scripts/gitworkshop/pr.sh push                 # checks, pushes your branch, then pr/, which opens or updates the PR
webrtc/scripts/gitworkshop/pr.sh push --force         # after an amend or rebase
```

The feature is short (20 characters at most), so with the name `alice`,
`start script` makes `alice-script` and `pr/alice-script`.

`start` stops if your branch has work `main` lacks, so you decide whether to
keep going on it. `push` refuses the base branch, a `pr/` branch, unsaved
changes, a missing push guard, or failing checks. If origin refuses your own
branch, nothing is sent to `pr/`.

## Do I rename it back to keep using it?

**No.** Keep working on `pr/<topic>`. Each push updates the same pull request.

**Once it is merged, start a new branch from `main`** for your next change:

```bash
git switch main
git pull
git switch -c pr/<next-topic>
git branch -d pr/<topic>          # optional: remove the merged one
```

There are no long-lived personal branches on gitworkshop. One change, one
`pr/` branch.
