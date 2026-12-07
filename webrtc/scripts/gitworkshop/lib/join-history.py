#!/usr/bin/env python3
#
# The rewrite and the checks behind join-history.sh, run inside its work
# repository. The private names are replaced with private_names.py's own rules
# and allow list, line by line, so a joined tip holds exactly the files that
# `private_names.py apply` would leave: a plain `filter-repo --replace-text`
# would ignore the allow list and rename the environment variables, server paths
# and frozen migrations that live systems still read. Identities go through
# npubify-history.py's map, so the old history and the commits after it agree on
# who is which npub.
#
# Usage (inside the work repository):
#   join-history.py identities <authors-file> <rev>...   list emails with no npub
#   join-history.py rewrite <authors-file>                run git filter-repo on every ref
#   join-history.py verify                                names left in any file, path or message
#   join-history.py real-values <real-dump> <real-postman> -- <rev-list args>
#                                                         the guard's findings, unmasked, as a redact list
#
# The names come from PRIVATE_NAMES_FILE and PRIVATE_NAMES_ALLOW, as for private_names.py.
# JOIN_HISTORY_REDACT, when set, names a list of exact values (`<value>==>***REMOVED***`) taken
# out of every file version and message with no allow list: real data that older commits
# carried. A tip that still holds one fails the tree check, so a live value is fixed by a commit.

import importlib.util
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


names = _load("private_names", HERE.parent / "private_names.py")
npubify = _load("npubify_history", HERE / "npubify-history.py")

SYMLINK, SUBMODULE = b"120000", b"160000"


def git(*args, stdin=None):
    return subprocess.run(["git", *args], input=stdin, check=True, stdout=subprocess.PIPE).stdout


def load_rules():
    path = Path(os.environ.get("PRIVATE_NAMES_FILE", names.DEFAULT_DIR / "private-names.txt"))
    allow = Path(os.environ.get("PRIVATE_NAMES_ALLOW", path.parent / "private-names-allow.txt"))
    if not path.exists():
        sys.exit(f"join-history: no names file at {path}, so nothing could be replaced")
    return names.load_rules(path, allow)


def load_redact():
    path = os.environ.get("JOIN_HISTORY_REDACT")
    if not path:
        return []
    return names.load_rules_from_text(Path(path).read_text(), "")[0]


def is_text(data):
    return b"\0" not in data[:8000]


def scrub_lines(path, data, rules, allowed):
    lines = data.split(b"\n")
    return b"\n".join(ln if names._is_allowed(path, ln, allowed) else names.replace(ln, rules) for ln in lines)


def scrub_path(path, rules, allowed):
    if names._is_allowed(path, path.encode(), allowed):
        return path
    return names.replace(path.encode(), rules).decode()


def identities(authors, revs):
    people = npubify.load_map(authors)
    out = git("log", "--format=%ae%n%ce", *revs)
    return sorted({e for e in out.decode(errors="replace").split("\n")
                   if e and npubify.npub_of(e.encode(), people) is None})


def rewrite(authors):
    import git_filter_repo as fr

    rules, allowed = load_rules()
    redact = load_redact()
    people = npubify.load_map(authors)
    scrubbed = {}

    def file_info(filename, mode, blob_id, value):
        path = filename.decode(errors="surrogateescape")
        new_name = scrub_path(path, rules, allowed).encode(errors="surrogateescape")
        if mode in (SYMLINK, SUBMODULE):
            return new_name, mode, blob_id
        # Keyed by path too: the allow list decides per path, so one blob can scrub two ways.
        key = (path, blob_id)
        if key not in scrubbed:
            data = value.get_contents_by_identifier(blob_id)
            new = names.replace(scrub_lines(path, data, rules, allowed), redact) if is_text(data) else data
            scrubbed[key] = blob_id if new == data else value.insert_file_with_contents(new)
        return new_name, mode, scrubbed[key]

    def commit(c, _metadata):
        for who in ("author", "committer"):
            email = getattr(c, f"{who}_email")
            npub = npubify.npub_of(email, people)
            if npub is None:
                raise SystemExit(f"join-history: {email.decode(errors='replace')} has no npub")
            setattr(c, f"{who}_name", npub)
            setattr(c, f"{who}_email", npub)
        c.message = names.replace(names.replace(c.message, rules), redact)
        # filter-repo hands deletions to no file-info callback, so they are renamed here. A
        # deletion of a path this commit also writes is dropped: the joined single commit
        # deletes history's cleaned name and adds the old name, which becomes that same
        # path, and a deletion sorted after the write would lose the file.
        written = {ch.filename for ch in c.file_changes if ch.type != b"D"}
        changes = []
        for ch in c.file_changes:
            if ch.type == b"D":
                ch.filename = scrub_path(ch.filename.decode(errors="surrogateescape"), rules,
                                         allowed).encode(errors="surrogateescape")
                if ch.filename in written:
                    continue
            changes.append(ch)
        c.file_changes = changes

    # Never prune: an empty or degenerate commit that was published stays, so every
    # old commit still has its counterpart in the commit map.
    args = fr.FilteringOptions.parse_args([
        "--force", "--quiet", "--prune-empty", "never", "--prune-degenerate", "never",
        "--replace-refs", "delete-no-add",
    ])
    fr.RepoFilter(args, commit_callback=commit, file_info_callback=file_info).run()


def verify():
    rules, allowed = load_rules()
    redact = load_redact()
    findings = []
    for line in git("log", "--all", "--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x00%x01").split(b"\x00\x01"):
        parts = line.strip(b"\n").split(b"\x00")
        if len(parts) < 6:
            continue
        sha, an, ae, cn, ce, msg = parts[:6]
        if not all(n == e and npubify.NPUB.fullmatch(e.decode(errors="replace")) for n, e in ((an, ae), (cn, ce))):
            findings.append(f"{sha[:8].decode()}: an identity that is not <npub> <npub>")
        if names._first_rule(msg, rules):
            findings.append(f"{sha[:8].decode()}: private name in the message (rule {names._first_rule(msg, rules)})")
        if names._first_rule(msg, redact):
            findings.append(f"{sha[:8].decode()}: redacted value in the message (line {names._first_rule(msg, redact)} of the list)")
    pairs = set()
    raw = git("log", "--all", "--format=", "--raw", "-z", "--no-renames", "--no-abbrev", "-m")
    fields = raw.split(b"\0")
    i = 0
    while i + 1 < len(fields):
        head, path = fields[i], fields[i + 1]
        i += 2
        if not head.startswith(b":"):
            continue
        _, new_mode, _, new_blob, status = head[1:].split(b" ")
        if status != b"D" and new_mode not in (SYMLINK, SUBMODULE):
            pairs.add((path.decode(errors="surrogateescape"), new_blob))
    for path in sorted({p for p, _ in pairs}):
        if names._first_rule(path.encode(errors="surrogateescape"), rules) and \
                not names._is_allowed(path, path.encode(errors="surrogateescape"), allowed):
            findings.append(f"{path}:0: private name in the path")
    batch = subprocess.Popen(["git", "cat-file", "--batch"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    for path, blob in sorted(pairs):
        batch.stdin.write(blob + b"\n")
        batch.stdin.flush()
        size = int(batch.stdout.readline().split()[2])
        data = batch.stdout.read(size)
        batch.stdout.read(1)
        if not is_text(data):
            continue
        if names._first_rule(data, redact):
            findings.append(f"{path}: redacted value (line {names._first_rule(data, redact)} of the list) in blob {blob[:8].decode()}")
        for n, ln in enumerate(data.split(b"\n"), 1):
            rule = names._first_rule(ln, rules)
            if rule and not names._is_allowed(path, ln, allowed):
                findings.append(f"{path}:{n}: private name (rule {rule}) in blob {blob[:8].decode()}")
    batch.stdin.close()
    batch.wait()
    # Paths and rule numbers only, the way private_names.py reports: the text would publish the names.
    for f in findings:
        print(f)
    print(f"join-history verify: {len(findings)} finding(s) over {len(pairs)} file versions"
          if findings else f"join-history verify: OK, {len(pairs)} file versions")
    return 1 if findings else 0


def real_values(dump, postman, revs):
    import tempfile

    guard = _load("check_no_real_data", HERE.parent / "check-no-real-data.py")
    real = guard.load_real_values(dump, postman)
    allowed = guard._read_allow(HERE.parent / "made-up-allow.txt")
    # scan() reports through _mask so its output is safe to paste; this list needs the values.
    guard._mask = lambda _kind, value: value
    with tempfile.TemporaryDirectory() as out:
        # A clone that ran attach-history.sh grafts the old history in; what is published is
        # the commits themselves.
        subprocess.run([sys.executable, "-I", "-B", str(HERE / "export-objects.py"), "--out", out, "--", *revs],
                       check=True, env={**os.environ, "GIT_NO_REPLACE_OBJECTS": "1"})
        findings = guard.scan(out, real, allowed)
    unfit = sorted({f"{f.path}: {f.kind}" for f in findings
                    if f.kind == "risky path" or f.kind in guard.KEYS or b"\n" in f.shown})
    # Still written: a key header can be a test's made-up line, which only a person can tell.
    for value in sorted({f.shown for f in findings if f.kind != "risky path" and f.kind not in guard.KEYS
                         and b"\n" not in f.shown}):
        print(value.decode(errors="surrogateescape") + "==>***REMOVED***")
    if unfit:
        print("join-history: these cannot be redacted by value; check each by hand:", file=sys.stderr)
        for u in unfit:
            print(f"  {u}", file=sys.stderr)
        return 1
    return 0


def main(argv):
    if len(argv) >= 3 and argv[1] == "identities":
        missing = identities(argv[2], argv[3:])
        for e in missing:
            print(e)
        return 1 if missing else 0
    if len(argv) == 3 and argv[1] == "rewrite":
        rewrite(argv[2])
        return 0
    if len(argv) == 2 and argv[1] == "verify":
        return verify()
    if len(argv) >= 5 and argv[1] == "real-values" and argv[4] == "--":
        return real_values(argv[2], argv[3], argv[5:])
    print(__doc__ or "usage: join-history.py identities|rewrite|verify", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
