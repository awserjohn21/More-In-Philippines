description: "Use when writing or drafting a GitHub issue, ticket title, issue description, feature request, bug report, spike, or task ticket. Enforces a strong imperative title and a GitHub issue body with only Story, Acceptance Criteria, Notes, and Resources sections."
name: "GitHub Issue Writing Conventions"
---

# GitHub Issue Writing Conventions

Use these conventions whenever the user asks for a GitHub issue or ticket to be drafted.

## Title

- Start with a strong imperative verb such as `Add`, `Fix`, `Implement`, `Investigate`, `Document`, or `Refactor`.
- Make the title specific enough that the requested outcome is clear without reading the full issue.
- Prefer outcome-focused wording over vague topic labels.
- Avoid filler prefixes unless the repository already uses them consistently.

Examples:

- `Add offline retry handling for image upload failures`
- `Fix Android startup crash when model files are missing`
- `Investigate memory growth during long-running generation sessions`

Avoid:

- `Android issue`
- `Model bug`
- `Update feature`

## Description Structure

Write the issue body in GitHub-flavored Markdown. Keep it concise, organized, and actionable. Use only the following sections unless the user explicitly asks for another one.

- Write for both developers and an attorney stakeholder.
- Prefer plain language, short paragraphs, and limited bullet counts.
- Keep the main body easy to scan and avoid turning the issue into a long implementation spec by default.

### 💡 Story

- Explain why the work matters now.
- Identify who benefits from the change.
- Describe the intended outcome in plain language.
- Keep this section brief by default, usually 1 to 3 short sentences.
- Keep implementation detail out of this section unless it is necessary to understand the problem.

Preferred pattern:

`We need to [task or outcome] so that [user or stakeholder] can [benefit].`

### 🛠️ Acceptance Criteria

- Define what must be true for the issue to be considered done.
- Use short, actionable, verifiable bullet points.
- Prefer 3 to 5 bullets by default unless the task genuinely needs more.
- Focus on observable outcomes rather than unnecessary implementation detail.
- Include only criteria that materially clarify done-ness.

### 📜 Notes

- Optional section for developer-facing context.
- Use it for implementation hints, caveats, assumptions, related issue numbers, blocker notes, or non-blocking technical detail.
- Put extra technical detail here instead of overloading `💡 Story` or `🛠️ Acceptance Criteria`.
- If important information is missing, call it out here with `TBD` rather than inventing details.

### 📚 Resources

- Optional section for supporting links that help complete the work.
- Include planning docs, design references, Slack or email threads, related issues or PRs, and technical documentation when relevant.
- Omit this section if there are no useful links to include.

## Writing Rules

- Do not add default sections beyond `💡 Story`, `🛠️ Acceptance Criteria`, `📜 Notes`, and `📚 Resources` unless the user explicitly asks for them.
- Separate user or customer value from implementation details.
- Optimize for shared readability: an attorney should be able to understand the issue quickly, and a developer should still have enough context to execute.
- Preserve useful context from meetings, chat, documents, and prior work instead of leaving it outside the issue.
- Default to concise output and add more technical depth only when the task or user request requires it.
- Keep the final issue readable enough that another developer can pick it up without extra discovery work.

## Output Template

```md
## 💡 Story

We need to [task or outcome] so that [user or stakeholder] can [benefit].

## 🛠️ Acceptance Criteria

- [ ] Criterion 1
- [ ] Criterion 2
- [ ] Criterion 3

## 📜 Notes

- Optional implementation context, blockers, assumptions, or `TBD` items.

## 📚 Resources

- Optional links to docs, threads, issues, PRs, or references.
```
