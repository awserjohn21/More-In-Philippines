# Instructions for coding agents

For any AI coding agent working in this repository (Google Antigravity,
Claude Code, OpenAI Codex, or others). The project's full rules are in
[CLAUDE.md](CLAUDE.md): read it first and follow it strictly.

## SI Software Factory (Antigravity, Claude Code, Codex)

- **0-token local gate:** Run `./scripts/check.sh` before committing or pushing (`--quick` skips Rust workspace tests for fast frontend checks). Enable the shared pre-push hook once per clone: `git config core.hooksPath scripts/githooks`.
- **Platform policy:** [.agents/platform-policy.yaml](.agents/platform-policy.yaml) lists supported browsers, Node/`npm` runtime, Postgres/Actix targets, and intentional MLS crate pins.
- **Read-only auditors (`model: inherit`):** [.agents/agents/mil-online-auditor.md](.agents/agents/mil-online-auditor.md) (Antigravity), [.claude/agents/mil-online-auditor.md](.claude/agents/mil-online-auditor.md) (Claude Code), and [.agents/skills/si-audit/SKILL.md](.agents/skills/si-audit/SKILL.md) (OpenAI Codex and Antigravity). Never mutate files during an audit.
- **Task to tier guide (no hardcoded vendor names):**
  - **0 tokens (bash):** `tsc -b`, `eslint`, `jest`, Rust tests, MLS checks, em dashes, AI trailers -> `./scripts/check.sh`.
  - **Light/fast UI model:** routine read-only audits (dead code, doc drift, policy checks).
  - **Strong/reasoning UI model:** architecture, security/key/MLS wire-contract audits, multi-file debugging, and `/plan`.
  - If an explicit model override is unavailable, check local available models or fall back to `inherit` (active session model) and print a one-line notice.

The repository is on gitworkshop (Nostr, NIP-34) through `webrtc/scripts/gitworkshop/pr.sh`. Commit, push, merge, or deploy only when the owner asks.
