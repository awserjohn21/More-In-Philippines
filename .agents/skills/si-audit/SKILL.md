---
name: si-audit
description: >-
  Run a read-only SI Software Factory audit on MoreInLaw-Online using
  .agents/platform-policy.yaml. Works natively in OpenAI Codex, Google
  Antigravity, and Claude Code.
---

# SI Software Factory: Read-Only Audit Skill

Use this skill when asked to audit code health, dead code, doc drift, or policy compliance.

## Strict Rules

1. **Read-only:** Never edit files, run mutating commands, commit, or push. Humans approve every fix first.
2. **Respect intentional pins:** Read `.agents/platform-policy.yaml` first. Never flag `mdk-core 0.8`, `nostr 0.44`, or `npm` (not yet migrated to `pnpm`) as mistakes.
3. **Keep reports short and monitorable:** Simple English, bullet points, zero em dashes, max 10 findings with exact `file:line` paths.

## What to Check

- **Doc drift:** Compare `CLAUDE.md` and `AGENTS.md` against `webrtc/package.json` and `webrtc/src-rust/Cargo.toml`.
- **Dead code & browser APIs:** Obsolete polyfills, unused helpers, or legacy workarounds.
- **Security & wire contracts:** Confirm MLS wire compatibility with the mobile app, no `nsec` secrets, no real client data, no AI trailers, and no forbidden brand names (`VisionDrafter`, `AutoDrafter`, `Cloudflare`).

## Output Format

Group findings into:
- **High Priority** (security, broken invariants, active drift)
- **Cleanup Candidates** (dead code, obsolete workarounds)
- **Verified OK** (1 line confirming intentional pins were respected)
