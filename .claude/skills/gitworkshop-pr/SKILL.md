---
name: gitworkshop-pr
description: Use when starting a task or branch, committing and pushing, or opening or updating a pull request in this repo. Wraps webrtc/scripts/gitworkshop/pr.sh so nothing reaches the team repository by accident.
---

On gitworkshop a branch named `pr/<name>` opens a pull request; any other name
writes straight to the team repository, public for good. Work goes on your own
branch first and `webrtc/scripts/gitworkshop/pr.sh` moves it to `pr/`.

- **Start work:** `webrtc/scripts/gitworkshop/pr.sh start <feature>` (at most 20 characters) makes
  `<owner>-<feature>` and `pr/<owner>-<feature>` from the base branch and leaves you
  on the first; the owner is the name the developer chose with `git config pr.owner`.
  Never create a branch another way, and never work on the `pr/` branch.
  Exit 3 means the branch you are on still has unmerged work: **ask the user** whether to
  keep going on it or start a new one, and rerun with `--new` only on a yes.
- **Commit** on your own branch, following "Commits" in CLAUDE.md.
- **Before pushing a migration:** if the branch adds or changes a file in `db/migrations/`, `webrtc/docs/database/db-design.md` must have changed too ("Database" in CLAUDE.md). If it hasn't, update it first.
- **Push:** only when the user asked this turn, and only `webrtc/scripts/gitworkshop/pr.sh push`. It runs the
  checks, pushes your branch, then moves `pr/` up to it and pushes that. Never a raw
  `git push`, `git push --all` or `ngit send`. If it says your branch is pushed but `pr/`
  is not, tell the user; rerunning `push` finishes it.
- **After an amend or rebase:** **ask** before `push --force`; it rewrites public history.
- **Guard refusal:** show the user the install lines it printed and stop. Never install the guard unasked.
