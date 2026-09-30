#!/usr/bin/env python3
"""Generate db/schema.sql (production) from db/dump.sql (CI fixture).

dump.sql is a pg_dump WITH DATA — 131 users, 157 affidavit submissions, chat messages and
payment history belonging to real people. Loading it into a deployment seeds someone else's
personal data into every host's instance. schema.sql is the same structure with only the rows
an instance needs to function.

Re-run after any schema change and commit both files:
    python3 scripts/make-schema.py
"""
import re
import sys
from pathlib import Path

# Rows without which an instance does not work.
KEEP = {
    "persona_tab_permissions",      # Host Dashboard tab matrix
    "host_branding",                # white-label singleton (all NULL = built-in)
    "host_github_config",           # ticket-outbox singleton (all NULL = disabled)
    "lawyer_cleanup_worker_config",  # worker singleton
}

HEADER = """--
-- MIL - Online production schema.
--
-- GENERATED from db/dump.sql by scripts/make-schema.py — do not hand-edit.
-- Re-run that script after any schema change and commit both files.
--
-- Same structure as dump.sql with every row of operational and personal data removed.
-- dump.sql is the CI fixture and must never be loaded into a deployment.
--
-- Rows kept: persona_tab_permissions, host_branding, host_github_config,
-- lawyer_cleanup_worker_config — an instance does not function without them.
--
-- A database loaded from this file has NO super admin. Set BOOTSTRAP_SUPER_ADMIN_NPUB
-- before first boot; see docker-compose.deploy.yaml.
--

"""

COPY_RE = re.compile(r"^COPY public\.(\w+) \(")
BANNER_RE = re.compile(r"^-- ={10,}")
OWNER_RE = re.compile(r"^ALTER .* OWNER TO ")


def build(lines: list[str]) -> tuple[str, dict]:
    out: list[str] = []
    stats = {"emptied": 0, "kept": [], "inserts": 0, "fixture_notes": 0, "owners": 0}
    i = 0
    while i < len(lines):
        line = lines[i]

        # Banner-delimited notes explaining CI fixtures. The fixtures are gone from this file,
        # so the notes describe rows that are not here.
        if BANNER_RE.match(line):
            j = i + 1
            while j < len(lines) and not BANNER_RE.match(lines[j]):
                j += 1
            if j < len(lines) and "Postman/Newman test fixtures" in "\n".join(lines[i:j]):
                stats["fixture_notes"] += 1
                i = j + 1
                continue

        m = COPY_RE.match(line)
        if m:
            table = m.group(1)
            j = i
            while j < len(lines) and lines[j].rstrip() != "\\.":
                j += 1
            if table in KEEP:
                body = lines[i:j + 1]
                if table == "lawyer_cleanup_worker_config":
                    # Its updated_by_user_id points at a user that will not exist here, and the
                    # foreign key would reject the row on load.
                    body = [b.replace("\t82\t", "\t" + "\\N" + "\t") for b in body]
                out.extend(body)
                stats["kept"].append(table)
            else:
                out.append(line)
                out.append("\\.")
                stats["emptied"] += 1
            i = j + 1
            continue

        # Every INSERT in the dump is a test fixture (test users, rooms, blobs, pro bono codes).
        if line.startswith("INSERT INTO public."):
            while i < len(lines) and not lines[i].rstrip().endswith(";"):
                i += 1
            i += 1
            stats["inserts"] += 1
            continue

        # Fixture-only backfill; there are no users here to backfill.
        if line.startswith("UPDATE public.users SET tours_completed"):
            i += 1
            continue

        # `OWNER TO test_user` is the dump's own dev role. A production schema must not
        # require a role of that name to exist; objects belong to whoever loads the file.
        if OWNER_RE.match(line):
            stats["owners"] += 1
            i += 1
            continue

        out.append(line)
        i += 1

    return HEADER + "\n".join(out), stats


def main() -> int:
    root = Path(__file__).resolve().parent.parent
    dump, schema = root / "db" / "dump.sql", root / "db" / "schema.sql"
    if not dump.exists():
        print(f"missing {dump}", file=sys.stderr)
        return 1

    text, stats = build(dump.read_text(encoding="utf8", errors="ignore").split("\n"))
    schema.write_text(text, encoding="utf8")

    print(f"emptied {stats['emptied']} tables, dropped {stats['inserts']} INSERT statements, "
          f"{stats['fixture_notes']} fixture notes, {stats['owners']} OWNER TO lines")
    print(f"kept rows in: {', '.join(sorted(stats['kept']))}")
    print(f"{schema} — {len(text.encode()):,} bytes (dump.sql: {dump.stat().st_size:,})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
