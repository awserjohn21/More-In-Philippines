# Historical & Superseded Documentation

This folder holds documentation that no longer describes current or planned system
behavior, but is kept in the repo (rather than deleted) as a readable record of past
decisions, sessions, and designs. Nothing in here should be treated as current guidance —
if a doc anywhere else in the repo contradicts something in this folder, trust the other doc,
or better, trust the code.

## What belongs here

- **Dated session/fix logs** — a snapshot of "what we found and fixed on this date," useful
  as a record but not maintained afterward (e.g. `2026-06-19-issuesfix.md`, `story.md`).
- **Design/reference docs superseded by a later architecture**, where the original is kept
  for context rather than actively corrected in place (e.g. `CODEBASE.md`, an outdated
  onboarding snapshot; `AUTO_DRAFTER_API.md` / `AUTO_DRAFTER_AUTH.md`, pre-dating several
  major architecture changes).
- **Designs that were planned and explicitly cancelled or never built**, where the plan
  itself has some documentary value but following it today would be actively wrong
  (e.g. `SPLIT_PAYMENT_FLOW.md`, `SPLIT_PAYMENT_IMPLEMENTATION.md`, `localDB.md`).

## What does NOT belong here

- Anything still describing a **live, unresolved issue** (a bug, a security defect, an
  in-progress plan) — that stays wherever it currently lives, even if it also happens to be
  old. Age alone doesn't make a doc historical; only "no longer describes reality, and isn't
  trying to" does.
- Anything in `docs/plan-docs/` (repo root) or `webrtc/docs/plan-docs/` — those are
  gitignored, confidential internal planning/security docs, and moving them into this
  (tracked, committed) folder would accidentally publish them. Superseded or historical
  material that started in a `plan-docs/` folder stays there; don't relocate it here.

## How a doc gets moved here

Either a human or an AI assistant (Claude, Codex, or similar) can determine a doc belongs
here — usually after confirming, against the current code, that the doc's claims no longer
hold and aren't being actively maintained. When moving a doc in:

1. Fix any cross-references elsewhere in the repo that pointed at its old location.
2. Fix any cross-references *inside* the moved doc that assumed its old location.
3. If the doc doesn't already say so, add a short note at the top explaining what
   superseded it or why it's historical, and pointing at the doc that replaced it, if any.

See the repo-root `CLAUDE.md`'s "Historical & Superseded Documentation" note for the policy
this folder implements.
