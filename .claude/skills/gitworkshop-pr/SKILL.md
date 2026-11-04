---
name: gitworkshop-pr
description: Use when committing and pushing, or opening or updating a pull request in this repo. Wraps webrtc/scripts/gitworkshop/pr.sh so nothing reaches the team repository by accident.
---

On gitworkshop a branch named `pr/<name>` opens a pull request; any other name
writes straight to the team repository, public for good. Each developer works on
one branch; its pull request twin is the dated `pr/<branch>-<YYYYMMDD>`.

- **Work and commit on your own branch** only, following "Commits" in CLAUDE.md. Never work on
  the `pr/` branch, and never create another branch for a change.
- **Before pushing a migration:** if the branch adds or changes a file in `db/migrations/`, `webrtc/docs/database/db-design.md` must have changed too ("Things that will bite you" in CLAUDE.md). If it hasn't, update it first.
- **Push:** only when the user asked this turn, and only `webrtc/scripts/gitworkshop/pr.sh push`. It runs the
  checks, pushes your branch, then moves the twin up to it and pushes that. It reuses the
  twin while its pull request is open and makes a new dated one once it is merged, dropping
  the merged one locally. Never a raw `git push`, `git push --all` or `ngit send`. If it says
  your branch is pushed but the twin is not, tell the user; rerunning `push` finishes it.
  **A push that opens a pull request needs its title and description**
  (a new dated twin, or a twin whose first push failed). Draft them following
  `.github/instructions/github-pr-writing-conventions.instructions.md`, show them to the user,
  write the body as plain Markdown (no four-backtick fence) to a scratchpad file, then run
  `pr.sh push --title "…" --body FILE`. A push to a pull request that is already open takes no
  text; `ngit pr set-subject <id> --subject …` and `ngit pr set-cover-note <id> --body …`
  change it. People can run `pr.sh push --interactive`, which asks for the text; it needs a terminal.
- **After a merge:** `webrtc/scripts/gitworkshop/pr.sh sync` merges the base branch into your branch. It never pushes.
  On conflicts, tell the user and stop.
- **After an amend or rebase:** **ask** before `push --force`; it rewrites public history.
- **Guard refusal:** show the user the install lines it printed and stop. Never install the guard unasked.
