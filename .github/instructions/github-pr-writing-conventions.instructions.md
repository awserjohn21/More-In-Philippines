---
description: "Use when writing or drafting a GitHub pull request title or description. Enforces a strong imperative title and a PR body with Summary, Associated Issue, Steps to Test Locally, and Steps to Test sections."
name: "GitHub PR Writing Conventions"
---

# GitHub PR Writing Conventions

Use these conventions whenever the user asks for a GitHub pull request to be drafted.

## Title

- Start with a strong imperative verb such as `Add`, `Fix`, `Implement`, `Refactor`, `Remove`, or `Gate`.
- Make the title specific enough that the scope of the change is clear without reading the description.
- Prefer outcome-focused wording over implementation-detail labels.
- Avoid filler prefixes (`WIP:`, `[DRAFT]`) unless the PR is genuinely not ready for review.

Examples:

- `Gate clone to modes that require a local repo`
- `Fix accumulated-sats error message to show injection amount needed`
- `Add commit-range filtering to contribution counting`

Avoid:

- `Various fixes`
- `Update stuff`
- `PR for issue 29`

## Description Structure

Write the PR body in GitHub-flavored Markdown. Keep it concise, organized, and actionable. Use only the following sections unless the user explicitly asks for another one.

- Write for both developers and an attorney stakeholder.
- Prefer short bullet points over prose paragraphs.
- Keep the body easy to scan; avoid turning the PR into a design document.
- Include database migration number if applicable.

### 📋 Summary

- List what this PR changes, adds, or removes.
- Use one bullet per logical change — not one per commit or file.
- Describe the observable behavior change, not the internal code path.
- If the PR branches from a non-main base, note it explicitly as the last bullet.
- Keep each bullet short enough to read in one line.

### 🔗 Associated Issue

- Always include this section. Assume a GitHub issue was created before the PR was opened.
- Link exactly one issue per PR by default.
- Use the label `GitHub Issue:` followed by the full URL.
- If multiple issues are closed, list each on its own line with its label.

### 🖥️ Steps to Test Locally

Three fixed sub-sections in this order:

**Branch:** the branch name to check out.

**Build Steps:** the exact shell commands needed to compile or install. Use a fenced code block. Keep it to the minimum — do not repeat commands that any contributor would already know (e.g. `git clone`).

**Prerequisites:** environment or file setup the reviewer must do before running the test steps. Use a fenced code block or an indented example for file contents. If there are no unusual prerequisites, omit this sub-section.

### ✅ Steps to Test

- List the manual verification steps a reviewer should run.
- Use one bullet per distinct scenario or edge case.
- Write each step as a complete action followed by the expected result: `Run X and confirm Y`.
- Cover the happy path and the most important edge cases from the associated issue's acceptance criteria.
- Do not include steps that are automatically verified by CI (unit tests, linting).

## Output Format

The title and body are always written as separate blocks. The title comes first in its own block with no formatting. The body follows in a second block as GitHub-flavored Markdown.

## Code Block Formatting

- Wrap the entire PR body output in a four-backtick fence (```` ```` ````), not three.
- This prevents inner three-backtick code blocks (build steps, file examples, etc.) from terminating the outer block early when the user copies and pastes.
- Inner code blocks always remain at three backticks.

## Writing Rules

- Do not add default sections beyond `📋 Summary`, `🔗 Associated Issue`, `🖥️ Steps to Test Locally`, and `✅ Steps to Test` unless the user explicitly asks for them.
- Match the scope of the Summary to the diff — do not describe things the PR does not change.
- Prerequisites belong in `🖥️ Steps to Test Locally`, not scattered through the test steps.
- Keep test steps verifiable by a reviewer who has never seen the code before.
- If a test step requires a file (e.g. a wallets JSON), provide the minimum example inline rather than saying "create one yourself."
- Optimize for shared readability: an attorney should understand the purpose, and a developer should have enough context to review and test without asking follow-up questions.

## Output Template

The title block (no formatting):

```
PR title here
```

The body block:

````md
## 📋 Summary

- Change or addition 1
- Change or addition 2
- Change or addition 3

## 🔗 Associated Issue

- GitHub Issue: https://github.com/org/repo/issues/N   ← always present; fill in the URL

## 🖥️ Steps to Test Locally

**Branch:** `branch-name`

**Build Steps:**

\```sh
cargo build
\```

**Prerequisites:**

- A `.env` file with `GITHUB_TOKEN=ghp_...`, or use `--auth-token-stdin`
- A `wallets.json` file mapping contributor names to BTC addresses:
  \```json
  {
    "Alice Smith": "bc1qxy2kgdygjrsqtzq2n0yrf1234",
    "Bob Jones": "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf"
  }
  \```

## ✅ Steps to Test

- Run `cargo run -- X` and confirm Y
- Run `cargo run -- X` with Z present and confirm W
````
