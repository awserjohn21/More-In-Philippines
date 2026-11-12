#!/usr/bin/env python3
"""Finds, or replaces, private names (people, firms, machines, old repository names) in the
tracked files, so nothing private reaches the public gitworkshop repository.

The names never live in this repository: committing the list would publish it. They are read
from PRIVATE_NAMES_FILE (default ~/.config/moreinlaw/private-names.txt), in `git filter-repo
--replace-text` format, one `regex:<pattern>==><replacement>` per line, applied in order. The
same file rewrites the old history with filter-repo, so both get identical replacements. Lines
that must keep a name because a live system uses it are listed in PRIVATE_NAMES_ALLOW (default
private-names-allow.txt beside it), one `<path regex>::<line regex>` per line.

Without the names file, `check` prints "skipped" and passes: only someone who holds the list
can check against it.

Usage:
  private_names.py check [<repo>]   list each tracked file and line that holds a name
  private_names.py apply [<repo>]   replace them in place, renaming files whose path holds one
"""
import os
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

DEFAULT_DIR = Path.home() / ".config" / "moreinlaw"


@dataclass
class Finding:
    path: str
    line: int  # 0 when the name is in the path itself
    rule: int  # 1-based position of the matching rule in the names file


def load_rules_from_text(mapping, allow):
    rules = []
    for raw in mapping.splitlines():
        if not raw.strip() or raw.startswith("#"):
            continue
        expr, _, repl = raw.partition("==>")
        if expr.startswith("regex:"):
            pattern = re.compile(expr[len("regex:"):].encode())
        else:
            pattern = re.compile(re.escape(expr.encode()))
        rules.append((pattern, (repl or "***REMOVED***").encode()))
    allowed = []
    for raw in allow.splitlines():
        if not raw.strip() or raw.startswith("#"):
            continue
        path_re, _, line_re = raw.partition("::")
        allowed.append((re.compile(path_re), re.compile(line_re.encode() or b".")))
    return rules, allowed


def load_rules(mapping_path, allow_path):
    allow = Path(allow_path).read_text() if Path(allow_path).exists() else ""
    return load_rules_from_text(Path(mapping_path).read_text(), allow)


def replace(data, rules):
    for pattern, repl in rules:
        data = pattern.sub(repl, data)
    return data


def _is_allowed(path, line, allowed):
    return any(p.search(path) and l.search(line) for p, l in allowed)


def _tracked(repo):
    out = subprocess.run(["git", "-C", str(repo), "ls-files", "-z"], check=True,
                         capture_output=True).stdout
    return [p.decode() for p in out.split(b"\0") if p]


def _text(repo, rel):
    p = Path(repo) / rel
    if not p.is_file() or p.is_symlink():
        return None
    data = p.read_bytes()
    return None if b"\0" in data[:8000] else data


def _first_rule(data, rules):
    for i, (pattern, _) in enumerate(rules, 1):
        if pattern.search(data):
            return i
    return 0


def check(repo, rules, allowed):
    findings = []
    for rel in _tracked(repo):
        hit = _first_rule(rel.encode(), rules)
        if hit and not _is_allowed(rel, rel.encode(), allowed):
            findings.append(Finding(rel, 0, hit))
        data = _text(repo, rel)
        if data is None:
            continue
        for n, line in enumerate(data.split(b"\n"), 1):
            hit = _first_rule(line, rules)
            if hit and not _is_allowed(rel, line, allowed):
                findings.append(Finding(rel, n, hit))
    return findings


def apply(repo, rules, allowed):
    changed = []
    for rel in _tracked(repo):
        data = _text(repo, rel)
        if data is not None:
            lines = data.split(b"\n")
            new = [ln if _is_allowed(rel, ln, allowed) else replace(ln, rules) for ln in lines]
            if new != lines:
                (Path(repo) / rel).write_bytes(b"\n".join(new))
                changed.append(rel)
        new_rel = replace(rel.encode(), rules).decode()
        if new_rel != rel and not _is_allowed(rel, rel.encode(), allowed):
            (Path(repo) / new_rel).parent.mkdir(parents=True, exist_ok=True)
            subprocess.run(["git", "-C", str(repo), "mv", rel, new_rel], check=True,
                           capture_output=True)
            if rel in changed:
                changed.remove(rel)
            changed.append(new_rel)
    return changed


def main(argv):
    if len(argv) < 2 or argv[1] not in ("check", "apply"):
        print("usage: private_names.py check|apply [<repo>]", file=sys.stderr)
        return 2
    repo = Path(argv[2] if len(argv) > 2 else ".").resolve()
    names = Path(os.environ.get("PRIVATE_NAMES_FILE", DEFAULT_DIR / "private-names.txt"))
    allow = Path(os.environ.get("PRIVATE_NAMES_ALLOW", names.parent / "private-names-allow.txt"))
    if not names.exists():
        print(f"private-names: skipped, no names file at {names}")
        return 0
    rules, allowed = load_rules(names, allow)
    if argv[1] == "apply":
        for rel in apply(repo, rules, allowed):
            print(f"changed: {rel}")
        return 0
    findings = check(repo, rules, allowed)
    # Paths and rule numbers only: printing the matched text would put the names in CI logs.
    for f in findings:
        print(f"{f.path}:{f.line}: private name (rule {f.rule})")
    print(f"private-names: {len(findings)} finding(s)" if findings else "private-names: OK")
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
