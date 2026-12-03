---
description: "Use when writing or drafting a gitworkshop issue, ticket title, issue description, feature request, bug report, spike, or task ticket. Enforces a strong imperative title and an issue body with only Story, Acceptance Criteria, Notes, and Resources sections."
name: "Issue Writing Conventions"
---

# Issue Writing Conventions

Use these conventions whenever an issue or ticket is drafted: a gitworkshop issue, or a Backlog
ticket in the CPG app, which uses the same template.

An issue on gitworkshop is a Nostr event. Open one with

```sh
ngit issue create --subject "Fix the payment error screen" --body "$(cat issue.md)" --label bug
```

or with gitworkshop.dev's New issue. Labels are added later with `ngit issue label`, the title is
changed with `ngit issue set-subject`, and `ngit issue resolved` closes one once the fix is merged.

**Issues are public on Nostr, for good.** Never write a client's or anyone's private name, the
firm's name, internal product names, contact details, office addresses or secrets in one. A Backlog
ticket in the CPG app stays on the office server and may name them, so strip them before a
maintainer publishes it as an issue.

## Title

- Start with a strong imperative verb such as `Add`, `Fix`, `Implement`, `Investigate`, `Document`, or `Refactor`.
- Make the title specific enough that the requested outcome is clear without reading the full issue.
- Prefer outcome-focused wording over vague topic labels.
- Avoid filler prefixes; a label (`bug`, `enhancement`, `documentation`) says the kind of work.

Examples:

- `Let only confirmed bookings into the lawyer's room`
- `Fix the video call dropping when a second camera is plugged in`
- `Investigate slow chat loading for lawyers with many clients`

Avoid:

- `Chat issue`
- `Video bug`
- `Update feature`

## Description Structure

Write the body in Markdown. Keep it concise, organized, and actionable. Use only the following
sections unless explicitly asked for another one.

- Write for both developers and an attorney stakeholder.
- Prefer plain language, short paragraphs, and limited bullet counts.
- Keep the main body easy to scan and avoid turning the issue into a long implementation spec by default.

### 💡 Story

- Explain why the work matters now.
- Identify who benefits from the change.
- Describe the intended outcome in plain language.
- Keep this section brief, usually 1 to 3 short sentences.
- Keep implementation detail out of this section unless it is needed to understand the problem.

Preferred pattern:

`We need to [task or outcome] so that [user or stakeholder] can [benefit].`

### 🛠️ Acceptance Criteria

- Define what must be true for the issue to be considered done.
- Use short, actionable, verifiable checklist items (`- [ ]`).
- Prefer 3 to 5 items unless the task genuinely needs more.
- Focus on observable outcomes rather than unnecessary implementation detail.
- Include only criteria that materially clarify done-ness.

### 📜 Notes

- Optional section for developer-facing context.
- Use it for implementation hints, caveats, assumptions, related issues, blocker notes, or non-blocking technical detail.
- Put extra technical detail here instead of overloading `💡 Story` or `🛠️ Acceptance Criteria`.
- If important information is missing, call it out here with `TBD` rather than inventing details.

### 📚 Resources

- Optional section for supporting links that help complete the work.
- Include design references, related gitworkshop issues or pull requests, docs in this repository, and technical documentation.
- Link only what is public: no links to private chats, email threads, confidential plans or the office server.
- Omit this section if there are no useful links.

## Writing Rules

- Do not add sections beyond `💡 Story`, `🛠️ Acceptance Criteria`, `📜 Notes`, and `📚 Resources` unless explicitly asked.
- Separate user or customer value from implementation details.
- Optimize for shared readability: an attorney should understand the issue quickly, and a developer should still have enough context to do the work.
- Preserve useful context from meetings, chat, documents, and prior work, minus anything private.
- Default to concise output and add technical depth only when the task needs it.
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

- Optional links to docs, related issues, pull requests, or references.
```
