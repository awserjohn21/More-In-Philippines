---
description: "Use when writing or drafting a gitworkshop pull request title or description. Enforces a strong imperative title and a PR body with Summary, Associated Issue, Steps to Test Locally, and Steps to Test sections."
name: "Pull Request Writing Conventions"
---

# Pull Request Writing Conventions

Use these conventions whenever a pull request on gitworkshop is drafted.

A pull request here is a Nostr event, published when a `pr/` branch is pushed. The title and
description travel with that push: `webrtc/scripts/gitworkshop/pr.sh push --title TEXT --body FILE`
(or `--interactive`) hands them to ngit as push options, and gitworkshop.dev shows them. Only the
push that opens the pull request carries them; later pushes to the same `pr/` branch add commits.
To change them afterwards, use `ngit pr set-subject` and `ngit pr set-cover-note`.

**Pull requests are public on Nostr, for good.** Never write a client's or anyone's private name,
the firm's name, internal product names, contact details, office addresses or secrets in a title
or body. A published event can be deleted only by request, and relays may keep it anyway.

## Title

- Start with a strong imperative verb such as `Add`, `Fix`, `Implement`, `Refactor`, `Remove`, or `Gate`.
- Make the title specific enough that the scope of the change is clear without reading the description.
- Prefer outcome-focused wording over implementation-detail labels.
- Avoid filler prefixes (`WIP:`, `[DRAFT]`); a pull request that is not ready is marked with `ngit pr draft`.

Examples:

- `Let only confirmed bookings into the lawyer's room`
- `Enter the pro bono code in four boxes in the app`
- `Show the payment error message instead of a blank screen`

Avoid:

- `Various fixes`
- `Update stuff`
- `PR for issue 29`

## Description Structure

Write the body in Markdown. Keep it concise, organized, and actionable. Use only the following
sections unless explicitly asked for another one.

- Write for both developers and an attorney stakeholder.
- Prefer short bullet points over prose paragraphs.
- Keep the body easy to scan; avoid turning the pull request into a design document.
- Include the database migration number if there is one.

### 📋 Summary

- List what this pull request changes, adds, or removes.
- Use one bullet per logical change — not one per commit or file.
- Describe the observable behavior change, not the internal code path.
- If the pull request targets a branch other than `main`, say so as the last bullet.
- Keep each bullet short enough to read in one line.

### 🔗 Associated Issue

- Always include this section. Assume an issue was opened on gitworkshop before the pull request.
- Link exactly one issue per pull request by default.
- Use the label `Issue:` followed by the issue's gitworkshop.dev URL (from `ngit issue view`).
- If several issues are closed, list each on its own line with its label.

### 🖥️ Steps to Test Locally

Three fixed sub-sections in this order:

**Branch:** the branch to check out: the `pr/` branch (`ngit pr checkout <id>`, or `git checkout pr/<name>` after a fetch).

**Build Steps:** the exact shell commands needed to build and run. Use a fenced code block. Keep it to the minimum — do not repeat what any contributor already does (`git clone`, `npm install`).

**Prerequisites:** environment or file setup the reviewer must do before the test steps, such as a `.env` value or a migration to apply. If there are none beyond the usual setup, omit this sub-section.

### ✅ Steps to Test

- List the manual verification steps a reviewer should run.
- Use one bullet per distinct scenario or edge case.
- Write each step as a complete action followed by the expected result: `Do X and confirm Y`.
- Cover the happy path and the most important edge cases from the issue's acceptance criteria.
- Do not include steps CI already checks (unit tests, linting, the migrations check).

## Output Format

The title and body are always written as separate blocks. The title comes first in its own block
with no formatting. The body follows in a second block as Markdown, and is saved to the file
`pr.sh push --body` reads.

## Code Block Formatting

- Wrap the entire body output in a four-backtick fence (```` ```` ````), not three.
- This prevents inner three-backtick code blocks (build steps, file examples) from ending the outer block early when copied.
- Inner code blocks always stay at three backticks.

## Writing Rules

- Do not add sections beyond `📋 Summary`, `🔗 Associated Issue`, `🖥️ Steps to Test Locally`, and `✅ Steps to Test` unless explicitly asked.
- Match the Summary to the diff — do not describe things the pull request does not change.
- Prerequisites belong in `🖥️ Steps to Test Locally`, not scattered through the test steps.
- Keep test steps verifiable by a reviewer who has never seen the code.
- If a test step needs a file or a value, give the minimum example inline rather than "create one yourself".
- No `Co-Authored-By:` or other AI-attribution line, in the body or in the commits.
- Optimize for shared readability: an attorney should understand the purpose, and a developer should be able to review and test without follow-up questions.

## Output Template

The title block (no formatting):

```
Pull request title here
```

The body block:

````md
## 📋 Summary

- Change or addition 1
- Change or addition 2
- Migration: 125_example_table.sql

## 🔗 Associated Issue

- Issue: <gitworkshop.dev issue URL>   ← always present; fill in the URL

## 🖥️ Steps to Test Locally

**Branch:** `pr/dev3-20261124`

**Build Steps:**

```sh
cd webrtc
npm run dev
```

**Prerequisites:**

- Apply the migration to your local database: `db/migrations/125_example_table.sql`
- In `webrtc/.env`, set `PROBONO_CODE_HMAC_KEY` to any 64 hex characters

## ✅ Steps to Test

- Sign in as a lawyer, open Bookings and confirm only confirmed bookings show a Join button
- Open the room link of an unconfirmed booking and confirm it is refused with a message
````
