Resolve the migration `015` numbering collision between ann-dev and teammate-a-dev

**Suggested label:** `bug`

## 💡 Story

`db/migrations/` is numbered sequentially off `main`, which currently ends at `014_universal_escalation.sql`. Three branches were cut from that point and two of them independently claim `015`:

- `ann-dev` (PR #243, open): `015_lawyer_approved_unique_npub.sql` — a partial unique index on `users.npub`.
- `teammate-a-dev`: `015_invoices_verify_url.sql` and `016_lawyer_btcpay_store.sql` — Lightning/BTCPay direct-payment columns.

Whichever of these two branches merges second will land a `015_*.sql` file that collides by filename with the one already on `main`. The SQL content itself does not conflict (verified: different tables/columns entirely — `users.npub` unique index vs. `invoices.verify_url` / `users.btcpay_*`), so this is a numbering/tooling problem, not a schema conflict. It is not something a third branch (this one) can fix by editing either branch's files directly, since that would just create a *different* merge conflict for whichever author didn't make the edit.

A parallel, unrelated account-deletion-integrity change on `teammate-d-dev` was also cut from `014` and originally claimed `015`–`019`; it was proactively renumbered to `018`–`022` to clear out of the way of both `ann-dev` and `teammate-a-dev`; this issue is only about the remaining `ann-dev` ↔ `teammate-a-dev` overlap at `015`.

## 🛠️ Acceptance Criteria

- [ ] Whichever of `ann-dev` / `teammate-a-dev` merges second renumbers its own `015`-prefixed migration(s) to the next free number *after* whatever the first branch to merge landed at (i.e. re-check `db/migrations/` at merge time, don't assume the numbers in this issue are still accurate).
- [ ] The renumbering branch also updates any in-repo references to its old migration number(s) (doc comments, `dump.sql` mirror sections, `SHARED_DB_CATCHUP.md` if applicable) — see the pattern used in `teammate-d-dev`'s renumber (018–022) for what to grep for.
- [ ] After both branches are merged, `db/migrations/` has no duplicate leading numbers and `webrtc/db/dump.sql` reflects both branches' schema changes.

## 📜 Notes

- Confirmed via a non-destructive dry run (loading `webrtc/db/dump.sql` into a scratch database, then applying all three `015`/`016`-numbered migrations from both branches on top in sequence) that the actual SQL applies cleanly regardless of which one is renumbered — this is purely a filename/ordering collision.
- No migration-tracking table exists (`db/migrations/SHARED_DB_CATCHUP.md`), so renumbering a migration file is safe file-rename churn, not a data migration.
- Neither branch's `015`/`016` migration adds a foreign key referencing `users`, so this collision is unrelated to (and does not block) the account-deletion-integrity FK work on `teammate-d-dev`.

## 📚 Resources

- `db/migrations/SHARED_DB_CATCHUP.md` — the existing runbook pattern for applying out-of-band migration sets to the shared DB; the renumbering branch should follow its style if it needs to document the change there.
- `webrtc/docs/Change-Code-docs.md` — records the full branch-by-branch migration allocation table as of the `teammate-d-dev` renumber, for context on how `018`–`022` were chosen.
